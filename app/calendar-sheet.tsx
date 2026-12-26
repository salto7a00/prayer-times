'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import {
  civilWeekday,
  getHijriDate,
  localCivilDate,
  zonedTimeToUtc,
  type CivilDate,
  type HijriDate,
} from '@/lib/hijri'
import { computePrayerTimes } from '@/lib/prayer'
import { clockText, fastingReason } from '@/lib/schedule'
import { WEEKDAY_LABELS, type AppSettings } from '@/lib/settings'

// Columns start on Saturday, like calendars in Egypt.
const WEEK_HEADERS = [
  'السبت',
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
]

const GREG_MONTH_FMT = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
  timeZone: 'UTC',
  month: 'long',
  year: 'numeric',
})

const pad2 = (n: number) => String(n).padStart(2, '0')
const isoOf = (c: CivilDate) => `${c.year}-${pad2(c.month)}-${pad2(c.day)}`

type MonthView = { year: number; month: number }

type DayInfo = {
  civil: CivilDate
  iso: string
  weekday: number
  hijri: HijriDate
  fasting: string | null
  // A special day that is not a fasting day (Eid, days of Tashreeq).
  note: string | null
  isToday: boolean
}

function dayNote(hijri: HijriDate, fasting: string | null): string | null {
  if (fasting) return null
  if (hijri.month === 10 && hijri.day === 1) return '🎉 عيد الفطر — ممنوع الصيام'
  if (hijri.month === 12 && hijri.day === 10) {
    return '🎉 عيد الأضحى — ممنوع الصيام'
  }
  if (hijri.month === 12 && hijri.day >= 11 && hijri.day <= 13) {
    return 'أيام التشريق — ممنوع الصيام'
  }
  return null
}

function hijriRangeText(first: HijriDate, last: HijriDate): string {
  if (first.month === last.month && first.year === last.year) {
    return `${first.monthName} ${first.year} هـ`
  }
  if (first.year === last.year) {
    return `${first.monthName} – ${last.monthName} ${first.year} هـ`
  }
  return `${first.monthName} ${first.year} هـ – ${last.monthName} ${last.year} هـ`
}

function shiftMonth(view: MonthView, delta: number): MonthView {
  const m = view.month + delta
  return {
    year: view.year + Math.floor((m - 1) / 12),
    month: ((((m - 1) % 12) + 12) % 12) + 1,
  }
}

// Month calendar (iPhone style sheet) with Hijri + Gregorian dates, fasting
// days and prayer times for the selected day.
export default function CalendarSheet({
  settings,
  now,
  onClose,
}: {
  settings: AppSettings
  now: Date
  onClose: () => void
}) {
  const tz = settings.timezone
  const today = localCivilDate(now, tz)
  const todayIso = isoOf(today)
  const [view, setView] = useState<MonthView>(() => ({
    year: today.year,
    month: today.month,
  }))
  const [selectedIso, setSelectedIso] = useState(todayIso)

  // The parent re-renders every second (clock), so keep onClose in a ref.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current()
    }
    window.addEventListener('keydown', onKey)
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      window.removeEventListener('keydown', onKey)
      document.body.style.overflow = previous
    }
  }, [])

  const month = useMemo(() => {
    const daysInMonth = new Date(Date.UTC(view.year, view.month, 0)).getUTCDate()
    const first: CivilDate = { year: view.year, month: view.month, day: 1 }
    const startOffset = (civilWeekday(first) + 1) % 7
    const days: DayInfo[] = []
    for (let day = 1; day <= daysInMonth; day++) {
      const civil: CivilDate = { year: view.year, month: view.month, day }
      const noon = zonedTimeToUtc(civil.year, civil.month, civil.day, 12, 0, tz)
      const hijri = getHijriDate(noon, tz)
      const fasting = fastingReason(civil, tz)
      days.push({
        civil,
        iso: isoOf(civil),
        weekday: civilWeekday(civil),
        hijri,
        fasting,
        note: dayNote(hijri, fasting),
        isToday: isoOf(civil) === todayIso,
      })
    }
    return {
      days,
      startOffset,
      title: GREG_MONTH_FMT.format(new Date(Date.UTC(view.year, view.month - 1, 15))),
      hijriRange: hijriRangeText(days[0].hijri, days[days.length - 1].hijri),
    }
  }, [view, tz, todayIso])

  const selected = month.days.find((d) => d.iso === selectedIso) ?? month.days[0]
  const isCurrentMonth = view.year === today.year && view.month === today.month

  const detail = useMemo(() => {
    if (!selected) return null
    const c = selected.civil
    const noon = zonedTimeToUtc(c.year, c.month, c.day, 12, 0, tz)
    const greg = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      timeZone: tz,
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(noon)
    const t = computePrayerTimes(
      settings.latitude,
      settings.longitude,
      settings.method,
      c,
    )
    return {
      greg: `${greg} م`,
      times: [
        { label: 'الفجر', time: clockText(t.fajr, tz) },
        { label: 'الشروق', time: clockText(t.sunrise, tz) },
        { label: 'الظهر', time: clockText(t.dhuhr, tz) },
        { label: 'العصر', time: clockText(t.asr, tz) },
        { label: 'المغرب', time: clockText(t.maghrib, tz) },
        { label: 'العشاء', time: clockText(t.isha, tz) },
      ],
    }
  }, [selected, tz, settings.latitude, settings.longitude, settings.method])

  function goMonth(delta: number) {
    const next = shiftMonth(view, delta)
    setView(next)
    const isCurrent = next.year === today.year && next.month === today.month
    setSelectedIso(
      isCurrent ? todayIso : isoOf({ year: next.year, month: next.month, day: 1 }),
    )
  }

  function goToday() {
    setView({ year: today.year, month: today.month })
    setSelectedIso(todayIso)
  }

  return (
    <div
      className="cal-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="تقويم الشهر"
      onClick={() => onCloseRef.current()}
    >
      <div className="cal-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="cal-grab" aria-hidden="true" />
        <div className="cal-top">
          <span className="cal-title">📅 التقويم</span>
          <button
            type="button"
            className="cal-close"
            onClick={() => onCloseRef.current()}
            aria-label="إغلاق التقويم"
          >
            ✕
          </button>
        </div>

        <div className="cal-head">
          <button
            type="button"
            className="cal-nav"
            dir="ltr"
            onClick={() => goMonth(-1)}
            aria-label="الشهر اللي فات"
            title="الشهر اللي فات"
          >
            ›
          </button>
          <div className="cal-titles">
            <strong>{month.title}</strong>
            <span>{month.hijriRange}</span>
          </div>
          <button
            type="button"
            className="cal-nav"
            dir="ltr"
            onClick={() => goMonth(1)}
            aria-label="الشهر الجاي"
            title="الشهر الجاي"
          >
            ‹
          </button>
        </div>

        {!isCurrentMonth && (
          <button type="button" className="cal-today-btn" onClick={goToday}>
            ↩ ارجع للنهارده
          </button>
        )}

        <div className="cal-weekdays" aria-hidden="true">
          {WEEK_HEADERS.map((w) => (
            <span key={w}>{w}</span>
          ))}
        </div>

        <div className="cal-grid" role="group" aria-label={`أيام ${month.title}`}>
          {Array.from({ length: month.startOffset }, (_, i) => (
            <span key={`empty-${i}`} className="cal-empty" aria-hidden="true" />
          ))}
          {month.days.map((d) => (
            <button
              key={d.iso}
              type="button"
              className={`cal-cell${d.iso === selectedIso ? ' selected' : ''}${
                d.isToday ? ' today' : ''
              }`}
              onClick={() => setSelectedIso(d.iso)}
              aria-pressed={d.iso === selectedIso}
              aria-label={`${WEEKDAY_LABELS[d.weekday]} ${d.hijri.day} ${d.hijri.monthName} ${d.hijri.year} هـ`}
            >
              <span className="cal-greg">{d.civil.day}</span>
              <span className="cal-hijri">{d.hijri.day}</span>
              {(d.fasting || d.note) && (
                <span
                  className={`cal-mark${d.note ? ' note' : ''}`}
                  aria-hidden="true"
                >
                  {d.note ? '✨' : '🌙'}
                </span>
              )}
            </button>
          ))}
        </div>

        {selected && detail && (
          <div className="cal-detail">
            <div className="cal-detail-date">
              <strong>
                {WEEKDAY_LABELS[selected.weekday]}، {selected.hijri.day}{' '}
                {selected.hijri.monthName} {selected.hijri.year} هـ
              </strong>
              <span className="muted">{detail.greg}</span>
              {selected.isToday && <span className="today-pill">النهارده</span>}
            </div>
            {selected.fasting ? (
              <p className="cal-fast">🌙 صيام: {selected.fasting}</p>
            ) : selected.note ? (
              <p className="cal-note">{selected.note}</p>
            ) : (
              <p className="muted small cal-none">مش من أيام الصيام.</p>
            )}
            <div className="cal-times">
              {detail.times.map((t) => (
                <span key={t.label} className="cal-time">
                  <em>{t.label}</em>
                  <b>{t.time}</b>
                </span>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  )
}
