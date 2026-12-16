import type { Unit } from '../domain/admin.ts'

// Конфигурация TeaShop. UUID справочников связывает сервер, а не текст названия.
export const editorCategories = [
  { key: 'puer', label: 'Пуэр', mapKey: 'puer-island', location: 'Остров пуэра', unit: 'g' },
  { key: 'oolong', label: 'Улун', mapKey: 'oolong-valley', location: 'Долина улунов', unit: 'g' },
  { key: 'gaba', label: 'Габба', mapKey: 'gaba-city', location: 'Город габбы', unit: 'g' },
  { key: 'green', label: 'Зелёный чай', mapKey: 'green-gardens', location: 'Сады зелёного чая', unit: 'g' },
  { key: 'red', label: 'Красный чай', mapKey: 'red-mountains', location: 'Красные горы', unit: 'g' },
  { key: 'black', label: 'Чёрный чай', mapKey: 'red-mountains', location: 'Красные горы', unit: 'g' },
  { key: 'white', label: 'Белый чай', mapKey: 'white-peaks', location: 'Белые вершины', unit: 'g' },
  { key: 'yellow', label: 'Жёлтый чай', mapKey: 'yellow-ravine', location: 'Жёлтый туманный овраг', unit: 'g' },
  { key: 'herbal', label: 'Травяные напитки', mapKey: 'herbal-fields', location: 'Травяные просторы', unit: 'g' },
  { key: 'teaware', label: 'Посуда', mapKey: 'teaware-shop', location: 'Посудная лавка', unit: 'pcs' },
  { key: 'other', label: 'Другое', mapKey: 'treasury', location: 'Чайная сокровищница', unit: null },
] as const satisfies readonly { key: string; label: string; mapKey: string; location: string; unit: Unit | null }[]

export type EditorCategoryKey = typeof editorCategories[number]['key']
