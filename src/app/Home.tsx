import type { Product } from '../domain/catalog'
import { mockNews } from '../data/news'
import { Icon, PhotoPlaceholder } from './ui'

const news = mockNews.getNews().filter((item) => item.published)
  .sort((a, b) => a.sortOrder - b.sortOrder || b.publishedAt.localeCompare(a.publishedAt))
const date = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'long', timeZone: 'UTC' })

interface HomeProps {
  product: Product | undefined
  availableCount: number
  onPick: () => void
  onOpenProduct: () => void
  onCatalog: () => void
}

export function Home({ product, availableCount, onPick, onOpenProduct, onCatalog }: HomeProps) {
  return (
    <div className="section-stack">
      <section className="card hero" aria-labelledby="welcome-title">
        <div className="hero-landscape" aria-hidden="true"><span /><span /><span /></div>
        <div className="hero-content">
          <span className="eyebrow">Маленький чайный ритуал</span>
          <h2 id="welcome-title">Время для<br />хорошего чая</h2>
          <p>Знакомьтесь с новостями и находите чай для следующего знакомства.</p>
          <button className="button-primary" onClick={onCatalog}>Открыть каталог <Icon name="arrow" /></button>
          <p className="helper">Демонстрационная коллекция</p>
        </div>
      </section>
      <section className="card discovery-card" aria-labelledby="random-title">
        <span className="eyebrow">Навстречу новому вкусу</span>
        <h2 id="random-title">Какой чай попробовать?</h2>
        <p>Случайный выбор среди опубликованных чаёв с доступными вариантами.</p>
        {availableCount > 0 ? (
          <button className="button-secondary" onClick={onPick}><Icon name="shuffle" />{product ? 'Выбрать ещё раз' : 'Выбрать чай'}</button>
        ) : <p role="status">Сейчас нет доступного чая для выбора.</p>}
        {availableCount === 1 && <p className="muted">Доступен только один чай — повторный выбор покажет его же.</p>}
        <div aria-live="polite" aria-atomic="true">
          {product && (
            <article className="random-result">
              <PhotoPlaceholder />
              <h3>{product.name}</h3>
              <p>{product.description}</p>
              <p className="muted">Выберите вариант и количество в карточке товара.</p>
              <button className="button-primary" onClick={onOpenProduct}>Открыть товар <Icon name="arrow" /></button>
            </article>
          )}
        </div>
      </section>
      <section aria-labelledby="news-title">
        <span className="eyebrow">Из жизни магазина</span>
        <h2 id="news-title">Новости магазина</h2>
        <p className="muted">Демонстрационные публикации. Управление через админку появится позже.</p>
        <div className="section-stack">
          {news.length ? news.map((item) => (
            <article className="card news-card" key={item.id}>
              <time className="muted" dateTime={item.publishedAt}>{date.format(new Date(item.publishedAt))}</time>
              <h3>{item.title}</h3>
              <p>{item.body}</p>
            </article>
          )) : <p>Пока нет опубликованных новостей.</p>}
        </div>
      </section>
    </div>
  )
}
