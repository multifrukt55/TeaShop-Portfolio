export interface StoreConfig {
  name: string
  currency: string
  locale: string
  demo: boolean
  randomProductCategoryIds: readonly string[]
}

// Временные значения для каркаса, не настройки клиента.
export const storeConfig: StoreConfig = {
  name: 'TeaShop · демо',
  currency: 'BYN',
  locale: 'ru-RU',
  demo: true,
  randomProductCategoryIds: ['green', 'black', 'red', 'oolong', 'puer', 'gaba', 'white', 'yellow', 'herbal'],
}
