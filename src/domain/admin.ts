/** Контракт реальных сущностей. Демокаталог не является источником этих записей. */
export type EntityId = string
export type PublicationStatus = 'draft' | 'published' | 'archived'
export type Unit = 'g' | 'pcs'
export interface ManagedProduct {
  id: EntityId; name: string; description: string; status: PublicationStatus; displayOrder: number
  categoryIds: EntityId[]; locationIds: EntityId[]; createdAt: string; updatedAt: string
}
export interface ManagedVariant {
  id: EntityId; productId: EntityId; name: string; unit: Unit; amount: number
  priceMinor: number; currency: 'BYN'; available: boolean; displayOrder: number
}
export interface ManagedCategory { id: EntityId; name: string; status: PublicationStatus; displayOrder: number }
export interface ManagedLocation extends ManagedCategory { categoryIds: EntityId[]; productIds: EntityId[] }
export interface ProductPhoto {
  id: EntityId; productId: EntityId; displayOrder: number; primary: boolean; displayVersionId: EntityId | null
}
export interface ImageVersion {
  id: EntityId; imageId: EntityId; version: number; kind: 'original' | 'processed'
  bucket: string; objectKey: string; sha256: string; mime: string; sizeBytes: number
  approval: 'pending' | 'approved' | 'rejected'; createdAt: string
}
export interface ManagedNews { id: EntityId; title: string; body: string; status: PublicationStatus; displayOrder: number }
export type OrderStatus = 'new' | 'confirmed' | 'completed' | 'cancelled'
export interface ManagedOrder {
  id: EntityId; status: OrderStatus; currency: 'BYN'; subtotalMinor: number
  customerAuthUserId: EntityId | null; customerTelegramId: string | null
  method: 'delivery' | 'pickup'; idempotencyKey: string; createdAt: string
}
export interface OrderItemSnapshot {
  id: EntityId; orderId: EntityId; productId: EntityId | null; variantId: EntityId | null
  productName: string; variantName: string; unit: Unit; amount: number
  priceMinor: number; quantity: number; lineTotalMinor: number
}
export interface AdminUser {
  id: EntityId; role: 'owner'; active: boolean; telegramId: string | null; authUserId: EntityId | null
}
export interface AdminSessionRecord {
  id: EntityId; adminId: EntityId; kind: 'telegram' | 'browser'; expiresAt: string; revokedAt: string | null
}
export interface AuditEvent { id: EntityId; actorId: EntityId | null; action: string; createdAt: string }
export interface ShopConfiguration { name: string; currency: 'BYN'; settings: Record<string, unknown> }

export const adminSections = [
  { id: 'products', label: 'Товары' }, { id: 'images', label: 'Фотографии' },
  { id: 'news', label: 'Новости' },
  { id: 'orders', label: 'Заказы' }, { id: 'settings', label: 'Настройки' },
] as const
export type AdminSection = typeof adminSections[number]['id']
export interface AdminIdentity { id: EntityId; role: 'owner' }
export interface AdminSessionView { admin: AdminIdentity; expiresAt: string; csrfToken: string }
export interface AdminAuthOptions { telegram: boolean; emailOtp: boolean }
export interface AdminCapabilities { sections: typeof adminSections; writesEnabled: boolean; realOrdersEnabled: false; imagesEnabled: false }
