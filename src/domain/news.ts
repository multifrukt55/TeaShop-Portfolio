/** Содержимое новости отделено от интерфейса и способа хранения. */
export interface StoreNews {
  id: string
  title: string
  body: string
  published: boolean
  publishedAt: string
  sortOrder: number
}
