// Независимый малый набор для регрессий торгового ядра: доступность, суммы, возвраты.
import type { Category, Product } from '../../src/domain/catalog'

export interface CatalogDataSource {
  getCategories(): readonly Category[]
  getProducts(): readonly Product[]
}

const categories: Category[] = [
  { id: 'green', name: 'Зелёный чай' },
  { id: 'black', name: 'Чёрный чай' },
  { id: 'oolong', name: 'Улун' },
  { id: 'puer', name: 'Пуэр' },
  { id: 'gaba', name: 'Габба' },
  { id: 'red', name: 'Красный чай' },
  { id: 'white', name: 'Белый чай' },
  { id: 'yellow', name: 'Жёлтый чай' },
  { id: 'herbal', name: 'Травяные напитки' },
  { id: 'teaware', name: 'Посуда' },
  { id: 'other', name: 'Другое' },
]

// Числа — условные примеры в BYN, не результат валютной конвертации.
const products: Product[] = [
  {
    id: 'demo-green', name: 'Зелёный чай · пример',
    description: 'Демонстрационная карточка. Описание и ассортимент вводит владелец.',
    categoryIds: ['green'], published: true,
    variants: [
      { id: 'green-50', name: '50 г', priceMinor: 35000, available: true },
      { id: 'green-100', name: '100 г', priceMinor: 65000, available: true },
    ],
  },
  {
    id: 'demo-black', name: 'Чёрный чай · пример',
    description: 'Пример товара с одним вариантом. Цены условные.',
    categoryIds: ['black'], published: true,
    variants: [{ id: 'black-50', name: '50 г', priceMinor: 30000, available: true }],
  },
  {
    id: 'demo-oolong', name: 'Улун · пример',
    description: 'Пример недоступного варианта товара.',
    categoryIds: ['oolong'], published: true,
    variants: [{ id: 'oolong-50', name: '50 г', priceMinor: 45000, available: false }],
  },
  {
    id: 'demo-puer', name: 'Пуэр · пример', description: 'Демонстрационный товар для чайной карты и подборок.',
    categoryIds: ['puer'], published: true,
    variants: [{ id: 'puer-50', name: '50 г', priceMinor: 50000, available: true }],
  },
  {
    id: 'demo-gaba', name: 'Габба · пример', description: 'Пример товара с доступным и недоступным вариантом.',
    categoryIds: ['gaba', 'oolong'], published: true,
    variants: [
      { id: 'gaba-25', name: '25 г', priceMinor: 25000, available: false },
      { id: 'gaba-50', name: '50 г', priceMinor: 48000, available: true },
    ],
  },
  {
    id: 'demo-herbal', name: 'Травяной сбор · пример', description: 'Демонстрационный напиток для отдельной категории.',
    categoryIds: ['herbal'], published: true,
    variants: [{ id: 'herbal-50', name: '50 г', priceMinor: 20000, available: true }],
  },
  {
    id: 'demo-cup', name: 'Чайная пиала · пример', description: 'Демонстрационная посуда. Не участвует в случайном выборе чая.',
    categoryIds: ['teaware'], published: true,
    variants: [{ id: 'cup-one', name: '1 шт.', priceMinor: 60000, available: true }],
  },
  {
    id: 'demo-hidden', name: 'Скрытый чай · пример', description: 'Неопубликованный пример не показывается покупателю.',
    categoryIds: ['green'], published: false,
    variants: [{ id: 'hidden-50', name: '50 г', priceMinor: 10000, available: true }],
  },
]

export const legacyCatalogFixture: CatalogDataSource = {
  getCategories: () => structuredClone(categories),
  getProducts: () => structuredClone(products),
}
