import type { StoreNews } from '../domain/news'

export interface NewsDataSource {
  getNews(): readonly StoreNews[]
}

const news: StoreNews[] = [
  {
    id: 'demo-welcome', title: 'Знакомимся с магазином',
    body: 'Демонстрационная новость. Здесь владелец сможет рассказывать о магазине и публиковать объявления.',
    published: true, publishedAt: '2026-10-19', sortOrder: 1,
  },
  {
    id: 'demo-tea', title: 'Открываем чайные направления',
    body: 'Демонстрационная новость. На Главной уже можно случайно выбрать доступный чай из примеров ассортимента.',
    published: true, publishedAt: '2026-10-19', sortOrder: 2,
  },
]

export const mockNews: NewsDataSource = {
  getNews: () => structuredClone(news),
}
