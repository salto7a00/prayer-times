import type { Metadata } from 'next'
import Link from 'next/link'
import { EVENING_AZKAR, MORNING_AZKAR, type Zikr } from '@/lib/azkar'

export const metadata: Metadata = {
  title: 'الأذكار | مواعيد الصلاة والأذكار',
}

function ZikrList({ items }: { items: Zikr[] }) {
  return (
    <ol className="zikr-list">
      {items.map((zikr, i) => (
        <li key={i} className="zikr-item">
          <div className="zikr-text">{zikr.text}</div>
          <div className="zikr-meta">
            <span className="zikr-count">التكرار: {zikr.count}</span>
            {zikr.note && <span className="muted">{zikr.note}</span>}
          </div>
        </li>
      ))}
    </ol>
  )
}

export default function AzkarPage() {
  return (
    <main className="page">
      <div className="topbar">
        <div className="brand">
          <div className="brand-mark">۞</div>
          <div>
            <h1>الأذكار</h1>
            <p className="brand-sub">أذكار الصباح والمساء</p>
          </div>
        </div>
        <div className="row topbar-links">
          <Link className="btn" href="/duas">
            🤲 الأدعية
          </Link>
          <Link className="btn" href="/">
            رجوع لمواعيد الصلاة
          </Link>
        </div>
      </div>

      <section id="morning" className="card azkar-section">
        <h2 className="card-title">📿 أذكار الصباح</h2>
        <p className="muted small">
          من بعد صلاة الفجر إلى الضحى. التذكير بيوصلك بعد الفجر بربع ساعة.
        </p>
        <ZikrList items={MORNING_AZKAR} />
      </section>

      <section id="evening" className="card azkar-section">
        <h2 className="card-title">📿 أذكار المساء</h2>
        <p className="muted small">
          من بعد صلاة العصر إلى المغرب. التذكير بيوصلك بعد العصر بربع ساعة.
        </p>
        <ZikrList items={EVENING_AZKAR} />
      </section>
    </main>
  )
}
