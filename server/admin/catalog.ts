import { CatalogValidationError, validateCommand, uuidPattern, type CatalogCommand, type CatalogKind, type CatalogPage, type ProductInput, type TaxonomyInput } from '../../src/domain/admin-catalog.ts'
import { AdminError, readBody } from './security.ts'
export interface CatalogRepository {
  read(hash: string, query: Record<string, unknown>): Promise<CatalogPage>
  save(hash: string, kind: CatalogKind, command: CatalogCommand): Promise<ProductInput | TaxonomyInput>
}
export function catalogDatabaseError(error: { code?: string; message?: string }): never {
  const messages: Record<string, [number, string]> = {
    MEDIA_INVALID: [400, 'MEDIA_INVALID'], MEDIA_NOT_FOUND: [404, 'MEDIA_NOT_FOUND'], MEDIA_BUSY: [409, 'MEDIA_BUSY'], MEDIA_EXPIRED: [409, 'MEDIA_EXPIRED'], MEDIA_QUOTA: [429, 'MEDIA_QUOTA'], LOCATION_MISMATCH: [400, 'LOCATION_MISMATCH'], UNIT_MISMATCH: [400, 'UNIT_MISMATCH'],
    ADMIN_SESSION_REQUIRED: [401, 'ADMIN_SESSION_REQUIRED'], CATALOG_CONFLICT: [409, 'CATALOG_CONFLICT'],
    IDEMPOTENCY_CONFLICT: [409, 'IDEMPOTENCY_CONFLICT'], ENTITY_IN_USE: [409, 'ENTITY_IN_USE'],
    PUBLISH_REQUIREMENTS: [400, 'PUBLISH_REQUIREMENTS'], CATEGORY_UNAVAILABLE: [400, 'CATEGORY_UNAVAILABLE'],
    LOCATION_UNAVAILABLE: [400, 'LOCATION_UNAVAILABLE'], VARIANT_OWNERSHIP: [400, 'INVALID_CATALOG'], CATALOG_INVALID: [400, 'INVALID_CATALOG'],
  }
  const mapped = messages[error.message ?? '']
  if (mapped) throw new AdminError(...mapped)
  if (['23505','23503','23514','23502','22P02','22003','22001'].includes(error.code ?? '')) throw new AdminError(400, 'INVALID_CATALOG')
  if (error.code === 'PGRST202' || error.code === '42883' || error.code === '42703') throw new AdminError(503, 'CATALOG_MIGRATION_REQUIRED')
  throw new AdminError(503, 'CATALOG_BACKEND_UNAVAILABLE')
}
export async function catalogRequest(request: Request, path: string, hash: string, repository: CatalogRepository): Promise<unknown | undefined> {
  const url = new URL(request.url)
  if (request.method === 'GET' && (path === 'catalog' || /^products\/[0-9a-f-]+$/i.test(path))) {
    const item = path === 'catalog' ? undefined : path.split('/')[1]
    const categoryId = url.searchParams.get('category'), locationId = url.searchParams.get('location')
    const search = url.searchParams.get('search') ?? '', status = url.searchParams.get('status') ?? 'all', offset = Number(url.searchParams.get('offset') ?? '0')
    if ((item && !uuidPattern.test(item)) || search.length > 100 || !['all','draft','published','archived','unpublished'].includes(status) || (categoryId !== null && !uuidPattern.test(categoryId)) || (locationId !== null && !uuidPattern.test(locationId)) || !Number.isSafeInteger(offset) || offset < 0 || offset > 1e6) throw new AdminError(400, 'INVALID_CATALOG')
    const page = await repository.read(hash, item ? { id: item } : { search, status, offset, ...(url.searchParams.get('view') === 'locations' ? { view: 'locations' } : {}), ...(categoryId ? { categoryId } : {}), ...(locationId ? { locationId } : {}) })
    if (!item && (url.searchParams.get('view') === 'locations' || categoryId || locationId || status === 'unpublished') && page.list?.version !== 1) throw new AdminError(503, 'CATALOG_LIST_MIGRATION_REQUIRED')
    if (item && !page.products.length) throw new AdminError(404, 'CATALOG_NOT_FOUND')
    return page
  }
  const kind = path.match(/^(products|categories|locations)\/save$/)?.[1] as CatalogKind | undefined
  if (request.method === 'POST' && kind) {
    if (kind !== 'products') throw new AdminError(403, 'TAXONOMY_READ_ONLY')
    try { return await repository.save(hash, kind, validateCommand(kind, await readBody(request, 131072))) }
    catch (error) { if (error instanceof CatalogValidationError) throw new AdminError(400, 'INVALID_CATALOG'); throw error }
  }
  return undefined
}
