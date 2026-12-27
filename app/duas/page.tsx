import type { Metadata } from 'next'
import Link from 'next/link'
import { DUA_CATEGORIES, type Dua } from '@/lib/duas'

export const metadata: Metadata = {
  title: 'الأدعية | مواعيد الصلاة والأذكار',
}

function DuaList({ items }: { items: Dua[] }) {
  return (
    <ol className="zikr-list">
      {items.map((dua, i) => (
        <li key={i} className="zikr-item">
          <div className="zikr-text">{dua.text}</div>
          {(dua.ref || dua.note) && (
            <div className="zikr-meta">
              {dua.note && <span className="muted">{dua.note}</span>}
              {dua.ref && <span className="dua-ref">{dua.ref}</span>}
            </div>
          )}
        </li>
      ))}
    </ol>
  )
}

export default function DuasPage() {
  return (
    <main className="page">
      <div className="topbar">
        <div className="brand">
          <div className="brand-mark">🤲</div>
          <div>
            <h1>الأدعية</h1>
            <p className="brand-sub">أدعية من القرآن والسنة</p>
          </div>
        </div>
        <div className="row topbar-links">
          <Link className="btn" href="/quran">
            📖 المصحف
          </Link>
          <Link className="btn" href="/">
            رجوع للرئيسية
          </Link>
        </div>
      </div>

      <nav className="chips" aria-label="أقسام الأدعية">
        {DUA_CATEGORIES.map((cat) => (
          <a key={cat.id} className="chip" href={`#${cat.id}`}>
            {cat.icon} {cat.title}
          </a>
        ))}
      </nav>

      {DUA_CATEGORIES.map((cat) => (
        <section key={cat.id} id={cat.id} className="card azkar-section">
          <h2 className="card-title">
            {cat.icon} {cat.title}
          </h2>
          <DuaList items={cat.duas} />
        </section>
      ))}

      <p className="muted small footer-note">
        الأدعية من القرآن الكريم والسنة الصحيحة، ونقلها بالمعنى مع ذكر المصدر.
      </p>
    </main>
  )
}
