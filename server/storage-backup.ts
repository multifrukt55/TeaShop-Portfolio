import { createCipheriv, createDecipheriv, randomBytes, randomUUID, createHash } from 'node:crypto'
import { mkdir, writeFile, open } from 'node:fs/promises'
import { constants } from 'node:fs'
import { join } from 'node:path'

export interface BackupObject { bucket: string; key: string }
export interface BackupSource { get(bucket: string, key: string): Promise<Uint8Array> }
interface Manifest { version: 1; id: string; objects: (BackupObject & { size: number; sha256: string; file: string })[] }
const magic = Buffer.from('TSMEDIA1'), maxBytes = 10 * 1024 * 1024
const hash = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
function assertObject(object: BackupObject) {
  if (!['teashop-media','teashop-quarantine'].includes(object.bucket) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}(?:\/(?:original|display))?$/.test(object.key)
    || (object.bucket === 'teashop-media') !== object.key.includes('/')) throw new Error('BACKUP_OBJECT_INVALID')
}
function seal(bytes: Uint8Array, key: Uint8Array, aad: string) {
  if (key.length !== 32) throw new Error('BACKUP_KEY_INVALID')
  const nonce=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,nonce)
  cipher.setAAD(Buffer.from(aad))
  const body=Buffer.concat([cipher.update(bytes),cipher.final()])
  return Buffer.concat([magic,nonce,cipher.getAuthTag(),body])
}
function unseal(bytes: Uint8Array,key:Uint8Array,aad:string){
  const input=Buffer.from(bytes)
  if(key.length!==32||input.length<36||!input.subarray(0,8).equals(magic))throw new Error('BACKUP_INVALID')
  const cipher=createDecipheriv('aes-256-gcm',key,input.subarray(8,20));cipher.setAAD(Buffer.from(aad));cipher.setAuthTag(input.subarray(20,36))
  return Buffer.concat([cipher.update(input.subarray(36)),cipher.final()])
}
export async function readBackupKey(path:string){
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW)
  try{const info=await file.stat();if(!info.isFile()||info.size!==32||(info.mode&0o077)!==0||(process.getuid&&info.uid!==process.getuid()))throw new Error('BACKUP_KEY_PERMISSIONS');return await file.readFile()}finally{await file.close()}
}
export async function backupStorage(source:BackupSource,objects:BackupObject[],key:Uint8Array,output:string){
  if(key.length!==32||objects.length>100000)throw new Error('BACKUP_INVALID')
  const seen=new Set<string>();for(const object of objects){assertObject(object);const name=object.bucket+'/'+object.key;if(seen.has(name))throw new Error('BACKUP_DUPLICATE');seen.add(name)}
  await mkdir(output,{mode:0o700}) // Never overwrite an existing backup directory.
  const manifest:Manifest={version:1,id:randomUUID(),objects:[]}
  for(const [index,object]of objects.entries()){
    const bytes=await source.get(object.bucket,object.key)
    if(bytes.length<1||bytes.length>maxBytes)throw new Error('BACKUP_OBJECT_SIZE')
    const file=`${index}.bin`
    await writeFile(join(output,file),seal(bytes,key,`${manifest.id}/${index}`),{flag:'wx',mode:0o600})
    manifest.objects.push({...object,size:bytes.length,sha256:hash(bytes),file})
  }
  // The authenticated manifest is written last: an interrupted backup is never complete.
  await writeFile(join(output,'manifest.enc'),seal(Buffer.from(JSON.stringify(manifest)),key,'manifest'),{flag:'wx',mode:0o600})
  return {id:manifest.id,count:objects.length}
}
async function privateRead(path:string,max:number){
  const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW)
  try{const stat=await file.stat();if(!stat.isFile()||stat.size>max)throw new Error('BACKUP_FILE_INVALID');return await file.readFile()}finally{await file.close()}
}
export async function verifyStorageBackup(backup:string,key:Uint8Array,restoreTo?:string){
  const manifest=JSON.parse(unseal(await privateRead(join(backup,'manifest.enc'),4*1024*1024),key,'manifest').toString()) as Manifest
  if(manifest.version!==1||!/^[0-9a-f-]{36}$/.test(manifest.id)||!Array.isArray(manifest.objects)||manifest.objects.length>100000)throw new Error('BACKUP_MANIFEST_INVALID')
  const seen=new Set<string>();let bytes=0
  if(restoreTo)await mkdir(restoreTo,{mode:0o700}) // Local isolated restore only. No cloud upload API exists here.
  for(const [index,object]of manifest.objects.entries()){
    assertObject(object)
    const name=object.bucket+'/'+object.key
    if(seen.has(name)||object.file!==`${index}.bin`||!Number.isSafeInteger(object.size)||object.size<1||object.size>maxBytes)throw new Error('BACKUP_MANIFEST_INVALID')
    seen.add(name)
    const content=unseal(await privateRead(join(backup,object.file),maxBytes+36),key,`${manifest.id}/${index}`)
    if(content.length!==object.size||hash(content)!==object.sha256)throw new Error('BACKUP_HASH_MISMATCH')
    bytes+=content.length
    if(restoreTo){const path=join(restoreTo,object.bucket,object.key);await mkdir(path.slice(0,path.lastIndexOf('/')),{recursive:true,mode:0o700});await writeFile(path,content,{flag:'wx',mode:0o600})}
  }
  return {id:manifest.id,count:manifest.objects.length,bytes,objects:manifest.objects}
}
