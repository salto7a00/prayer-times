'use client'

import Link from 'next/link'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ayahAudioUrl,
  ayahIndex,
  flattenQuran,
  loadQuran,
  QURAN_AUDIO_CACHE,
  RECITER_NAME,
  surahHasBasmala,
  type FlatAyah,
  type QuranSurah,
} from '@/lib/quran'

const PROGRESS_KEY = 'prayer-quran-v1'
const MAIN_SETTINGS_KEY = 'prayer-app-settings-v1'
const WIRD_TARGETS = [5, 10, 15, 20, 30, 50, 100]
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/

type Stored = {
  // Where the user stopped reading.
  bookmark: { surah: number; ayah: number } | null
  // Today's wird: how many ayat, from which global index, which ones were read.
  target: number
  date: string
  start: number
  read: number[]
  lastSurah: number | null
  notifyWird: boolean
  wirdTime: string
}

function defaultStored(): Stored {
  return {
    bookmark: null,
    target: 10,
    date: '',
    start: 0,
    read: [],
    lastSurah: null,
    notifyWird: true,
    wirdTime: '20:00',
  }
}

function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

function todayString(d = new Date()): string {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

function loadStored(): Stored {
  try {
    const raw = localStorage.getItem(PROGRESS_KEY)
    if (!raw) return defaultStored()
    const o = JSON.parse(raw) as Partial<Stored>
    const target = WIRD_TARGETS.includes(Number(o.target))
      ? Number(o.target)
      : 10
    const bookmark =
      o.bookmark &&
      Number.isInteger(o.bookmark.surah) &&
      Number.isInteger(o.bookmark.ayah) &&
      o.bookmark.surah >= 1 &&
      o.bookmark.surah <= 114 &&
      o.bookmark.ayah >= 1
        ? { surah: o.bookmark.surah, ayah: o.bookmark.ayah }
        : null
    return {
      bookmark,
      target,
      date: typeof o.date === 'string' ? o.date : '',
      start: Number.isInteger(o.start) && (o.start as number) >= 0 ? Number(o.start) : 0,
      read: Array.isArray(o.read)
        ? o.read.filter((n) => Number.isInteger(n) && n >= 0)
        : [],
      lastSurah:
        Number.isInteger(o.lastSurah) &&
        (o.lastSurah as number) >= 1 &&
        (o.lastSurah as number) <= 114
          ? Number(o.lastSurah)
          : null,
      notifyWird: o.notifyWird !== false,
      wirdTime:
        typeof o.wirdTime === 'string' && TIME_RE.test(o.wirdTime)
          ? o.wirdTime
          : '20:00',
    }
  } catch {
    return defaultStored()
  }
}

type MainReminder = { notifyWird: boolean; wirdTime: string }

// The daily wird reminder lives in the main app settings, so the server
// scheduler sends it as a push notification even when the app is closed.
function readMainReminder(): MainReminder | null {
  try {
    const raw = localStorage.getItem(MAIN_SETTINGS_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as Record<string, unknown>
    return {
      notifyWird: s.notifyWird !== false,
      wirdTime:
        typeof s.wirdTime === 'string' && TIME_RE.test(s.wirdTime)
          ? s.wirdTime
          : '20:00',
    }
  } catch {
    return null
  }
}

async function writeMainReminder(
  notifyWird: boolean,
  wirdTime: string,
): Promise<'synced' | 'saved' | 'missing'> {
  try {
    const raw = localStorage.getItem(MAIN_SETTINGS_KEY)
    if (!raw) return 'missing'
    const current = JSON.parse(raw) as Record<string, unknown>
    const next = { ...current, notifyWird, wirdTime }
    localStorage.setItem(MAIN_SETTINGS_KEY, JSON.stringify(next))
    const reg =
      'serviceWorker' in navigator
        ? await navigator.serviceWorker.getRegistration('/')
        : null
    const sub =
      reg && 'pushManager' in reg ? await reg.pushManager.getSubscription() : null
    if (!sub) return 'saved'
    const res = await fetch('/api/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ subscription: sub.toJSON(), settings: next }),
    })
    return res.ok ? 'synced' : 'saved'
  } catch {
    return 'saved'
  }
}

function surahTypeLabel(type: string): string {
  return type === 'medinan' || type === 'madinah' ? 'مدنية' : 'مكية'
}

type DownloadState = { label: string; done: number; total: number } | null

type View =
  | { kind: 'home' }
  | { kind: 'surah'; surah: number; focusIndex?: number }

export default function QuranApp() {
  const [data, setData] = useState<QuranSurah[] | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [stored, setStored] = useState<Stored | null>(null)
  const [view, setView] = useState<View>({ kind: 'home' })
  const [cached, setCached] = useState<Set<string>>(new Set())
  const [download, setDownload] = useState<DownloadState>(null)
  const [playing, setPlaying] = useState<number | null>(null)
  const [message, setMessage] = useState('')
  const [reminderMsg, setReminderMsg] = useState('')
  const [query, setQuery] = useState('')
  const [online, setOnline] = useState(true)

  const storedRef = useRef<Stored | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const blobUrlRef = useRef<string | null>(null)
  const cancelDlRef = useRef(false)
  const continuousRef = useRef(false)

  const { flat, starts } = useMemo(() => {
    if (!data) return { flat: [] as FlatAyah[], starts: [] as number[] }
    return flattenQuran(data)
  }, [data])

  const refreshCached = useCallback(async () => {
    try {
      if (typeof caches === 'undefined') return
      const cache = await caches.open(QURAN_AUDIO_CACHE)
      const keys = await cache.keys()
      setCached(new Set(keys.map((k) => k.url)))
    } catch {
      // cache not available in this browser context
    }
  }, [])

  function commit(next: Stored) {
    storedRef.current = next
    setStored(next)
    try {
      localStorage.setItem(PROGRESS_KEY, JSON.stringify(next))
    } catch {
      // storage may be blocked (private mode); the page still works in memory
    }
  }

  function stopAudio() {
    const a = audioRef.current
    if (a) {
      a.onended = null
      a.onerror = null
      a.pause()
      a.removeAttribute('src')
      try {
        a.load()
      } catch {
        // ignore
      }
    }
    if (blobUrlRef.current) {
      URL.revokeObjectURL(blobUrlRef.current)
      blobUrlRef.current = null
    }
    continuousRef.current = false
    setPlaying(null)
  }

  useEffect(() => {
    let cancelled = false
    const initial = loadStored()
    const main = readMainReminder()
    if (main) {
      initial.notifyWird = main.notifyWird
      initial.wirdTime = main.wirdTime
    }
    storedRef.current = initial
    setStored(initial)
    setOnline(navigator.onLine)

    const onOnline = () => setOnline(true)
    const onOffline = () => setOnline(false)
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)

    const onVisible = () => {
      if (document.visibilityState === 'visible') void refreshCached()
    }
    document.addEventListener('visibilitychange', onVisible)

    void refreshCached()

    // The service worker keeps the page and its files for offline use.
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {})
    }

    loadQuran()
      .then((q) => {
        if (cancelled) return
        setData(q)
        setLoadError(false)
      })
      .catch(() => {
        if (!cancelled) setLoadError(true)
      })

    return () => {
      cancelled = true
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
      document.removeEventListener('visibilitychange', onVisible)
      const a = audioRef.current
      if (a) {
        a.pause()
        a.removeAttribute('src')
      }
      if (blobUrlRef.current) URL.revokeObjectURL(blobUrlRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [refreshCached])

  // A new day: today's wird starts where the user stopped reading.
  useEffect(() => {
    if (!flat.length) return
    const s = storedRef.current
    if (!s) return
    const today = todayString()
    if (s.date === today) {
      // keep the stored range inside the Quran
      const end = Math.min(s.start + s.target - 1, flat.length - 1)
      const read = s.read.filter((i) => i >= s.start && i <= end)
      if (end !== s.start + s.target - 1 || read.length !== s.read.length) {
        commit({ ...s, read })
      }
      return
    }
    const fromBookmark = s.bookmark ? ayahIndex(starts, s.bookmark) : -1
    const start =
      fromBookmark >= 0
        ? fromBookmark
        : s.date === ''
          ? 0
          : Math.min(s.start + s.target, flat.length - 1)
    const first = flat[start]
    commit({
      ...s,
      date: today,
      start,
      read: [],
      bookmark: s.bookmark ?? { surah: first.surah, ayah: first.ayah },
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flat])

  const surahDownloaded = useMemo(() => {
    if (!data) return [] as boolean[]
    return data.map((s) => {
      if (cached.size === 0) return false
      return s.verses.every((v) => cached.has(ayahAudioUrl(s.id, v.id)))
    })
  }, [data, cached])

  const filteredSurahs = useMemo(() => {
    if (!data) return []
    const q = query.trim()
    if (!q) return data
    return data.filter(
      (s) =>
        s.name.includes(q) ||
        s.transliteration.toLowerCase().includes(q.toLowerCase()) ||
        String(s.id) === q,
    )
  }, [data, query])

  function surahName(id: number): string {
    return data?.[id - 1]?.name ?? `سورة ${id}`
  }

  function ayahLabel(index: number): string {
    const a = flat[index]
    return a ? `${surahName(a.surah)} — آية ${a.ayah}` : ''
  }

  // ---- Audio ------------------------------------------------------------

  async function playIndex(index: number, continuous: boolean) {
    const a = flat[index]
    if (!a) return
    stopAudio()
    setMessage('')
    const url = ayahAudioUrl(a.surah, a.ayah)
    let src = url
    let blobUrl: string | null = null
    try {
      if (typeof caches !== 'undefined') {
        const cache = await caches.open(QURAN_AUDIO_CACHE)
        const hit = await cache.match(url)
        if (hit) {
          blobUrl = URL.createObjectURL(await hit.blob())
          src = blobUrl
        }
      }
    } catch {
      // play from the network below
    }
    if (!blobUrl && !navigator.onLine) {
      setMessage(
        'الآية دي مش متحمّلة ومفيش نت. حمّل السورة أو الورد وقت ما يكون فيه نت.',
      )
      return
    }
    const audio = audioRef.current ?? (audioRef.current = new Audio())
    audio.preload = 'auto'
    blobUrlRef.current = blobUrl
    audio.src = src
    audio.onended = () => {
      if (!continuousRef.current) {
        setPlaying(null)
        return
      }
      const next = index + 1
      const nextAyah = flat[next]
      if (nextAyah && nextAyah.surah === a.surah) {
        void playIndex(next, true)
      } else {
        stopAudio()
      }
    }
    audio.onerror = () => {
      setMessage('مقدرناش نشغل الصوت. اتأكد من النت وجرّب تاني.')
      stopAudio()
    }
    try {
      await audio.play()
      continuousRef.current = continuous
      setPlaying(index)
    } catch {
      setMessage('المتصفح منع تشغيل الصوت. اضغط زرار التشغيل تاني.')
      stopAudio()
    }
  }

  // ---- Download for offline listening -----------------------------------

  async function downloadIndices(indices: number[], label: string) {
    if (!flat.length || download || indices.length === 0) return
    if (typeof caches === 'undefined') {
      setMessage(
        'التحميل مش متاح في المتصفح ده. استخدم Chrome أو ثبّت التطبيق على الشاشة الرئيسية.',
      )
      return
    }
    let cache: Cache
    try {
      cache = await caches.open(QURAN_AUDIO_CACHE)
    } catch {
      setMessage('التحميل مش متاح في المتصفح ده.')
      return
    }
    try {
      await navigator.storage?.persist?.()
    } catch {
      // not critical
    }
    cancelDlRef.current = false
    setMessage('')
    let done = 0
    const total = indices.length
    setDownload({ label, done, total })
    try {
      for (const i of indices) {
        if (cancelDlRef.current) break
        const a = flat[i]
        if (!a) continue
        const url = ayahAudioUrl(a.surah, a.ayah)
        if (!(await cache.match(url))) {
          const res = await fetch(url)
          if (!res.ok) throw new Error(`http ${res.status}`)
          await cache.put(url, res)
        }
        done++
        setDownload({ label, done, total })
        if (done % 5 === 0) void refreshCached()
      }
      void refreshCached()
      setMessage(
        cancelDlRef.current
          ? `تم إلغاء تحميل ${label}.`
          : `تم تحميل ${label} ✓ وتقدر تسمعها من غير نت.`,
      )
    } catch {
      void refreshCached()
      setMessage('التحميل وقف. اتأكد إن النت شغال واضغط تحميل تاني.')
    } finally {
      setDownload(null)
      cancelDlRef.current = false
    }
  }

  async function removeDownload(indices: number[], label: string) {
    if (typeof caches === 'undefined') return
    try {
      const cache = await caches.open(QURAN_AUDIO_CACHE)
      for (const i of indices) {
        const a = flat[i]
        if (a) await cache.delete(ayahAudioUrl(a.surah, a.ayah))
      }
      await refreshCached()
      setMessage(`تم حذف تحميل ${label}.`)
    } catch {
      setMessage('مقدرناش نحذف التحميل. جرّب تاني.')
    }
  }

  // ---- Reading progress and the daily wird ------------------------------

  function openSurah(surahId: number, focusIndex?: number) {
    const s = storedRef.current
    if (s && s.lastSurah !== surahId) commit({ ...s, lastSurah: surahId })
    setMessage('')
    setView({ kind: 'surah', surah: surahId, focusIndex })
    if (focusIndex !== undefined) {
      setTimeout(() => {
        document
          .getElementById(`ayah-${focusIndex}`)
          ?.scrollIntoView({ block: 'center' })
      }, 80)
    }
  }

  function goHome() {
    stopAudio()
    setMessage('')
    setView({ kind: 'home' })
    window.scrollTo({ top: 0 })
  }

  function setBookmark(index: number) {
    const s = storedRef.current
    const a = flat[index]
    if (!s || !a) return
    commit({ ...s, bookmark: { surah: a.surah, ayah: a.ayah } })
    setMessage(`تم حفظ المكان: ${surahName(a.surah)} — آية ${a.ayah}.`)
  }

  function markRead(index: number) {
    const s = storedRef.current
    if (!s || !flat.length) return
    const end = Math.min(s.start + s.target - 1, flat.length - 1)
    if (index < s.start || index > end) return
    if (s.read.includes(index)) return
    const read = [...s.read, index].sort((a, b) => a - b)
    const done = read.length >= s.target
    let bookmark = s.bookmark
    if (done) {
      const nextIdx = end + 1 < flat.length ? end + 1 : end
      const n = flat[nextIdx]
      if (n) bookmark = { surah: n.surah, ayah: n.ayah }
    }
    commit({ ...s, read, bookmark })
    if (done) setMessage('تم ورد اليوم ✓ ربنا يتقبل.')
  }

  function changeTarget(target: number) {
    const s = storedRef.current
    if (!s || !flat.length) return
    const end = Math.min(s.start + target - 1, flat.length - 1)
    const read = s.read.filter((i) => i >= s.start && i <= end)
    commit({ ...s, target, read })
  }

  function newWirdRound() {
    const s = storedRef.current
    if (!s || !flat.length) return
    const fromBookmark = s.bookmark ? ayahIndex(starts, s.bookmark) : -1
    const start =
      fromBookmark >= 0
        ? fromBookmark
        : Math.min(s.start + s.target, flat.length - 1)
    commit({ ...s, start, read: [] })
    setMessage('بدأنا ورد جديد من مكان التوقف.')
  }

  async function applyReminder(notifyWird: boolean, wirdTime: string) {
    const s = storedRef.current
    if (!s) return
    const time = TIME_RE.test(wirdTime) ? wirdTime : s.wirdTime
    commit({ ...s, notifyWird, wirdTime: time })
    if (!notifyWird) {
      setReminderMsg('تم إيقاف تنبيه ورد اليوم.')
      await writeMainReminder(false, time)
      return
    }
    setReminderMsg('جاري الحفظ...')
    const res = await writeMainReminder(true, time)
    if (res === 'synced') {
      setReminderMsg('تم الحفظ ✓ التنبيه هيوصلك على الجهاز ده حتى والتطبيق مقفول.')
    } else if (res === 'saved') {
      setReminderMsg(
        'تم الحفظ. فعّل الإشعارات من الصفحة الرئيسية عشان التنبيه يوصلك.',
      )
    } else {
      setReminderMsg(
        'تم الحفظ. احفظ موقعك في الصفحة الرئيسية مرة واحدة عشان التنبيه يوصلك.',
      )
    }
  }

  // ---- Render -----------------------------------------------------------

  const wirdStart = stored?.start ?? 0
  const wirdEnd = stored
    ? Math.min(stored.start + stored.target - 1, Math.max(0, flat.length - 1))
    : 0
  const readSet = useMemo(() => new Set(stored?.read ?? []), [stored])
  const wirdReadCount = readSet.size
  const wirdDone = stored != null && wirdReadCount >= stored.target

  const wirdIndices = useMemo(() => {
    if (!stored || !flat.length) return [] as number[]
    const out: number[] = []
    for (let i = wirdStart; i <= wirdEnd; i++) out.push(i)
    return out
  }, [stored, flat.length, wirdStart, wirdEnd])

  const currentSurah = view.kind === 'surah' ? data?.[view.surah - 1] : undefined
  const surahIndices = useMemo(() => {
    if (!currentSurah || !flat.length) return [] as number[]
    const base = starts[currentSurah.id]
    const out: number[] = []
    for (let i = 0; i < currentSurah.verses.length; i++) out.push(base + i)
    return out
  }, [currentSurah, flat.length, starts])

  const totalCached = cached.size
  const basmala = data?.[0]?.verses[0]?.text ?? ''

  return (
    <main className="page">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true">
            📖
          </div>
          <div>
            <h1>{view.kind === 'surah' && currentSurah ? `سورة ${currentSurah.name}` : 'المصحف'}</h1>
            <p className="brand-sub">
              رواية حفص عن عاصم · تلاوة {RECITER_NAME}
            </p>
          </div>
        </div>
        {view.kind === 'surah' ? (
          <button type="button" className="btn" onClick={goHome}>
            ‹ كل السور
          </button>
        ) : (
          <Link className="btn" href="/">
            رجوع للرئيسية
          </Link>
        )}
      </header>

      {loadError && (
        <section className="card">
          <p className="err">
            مقدرناش نحمّل نص المصحف. اتأكد إن النت شغال وجرّب تاني.
          </p>
          <button
            type="button"
            className="btn primary"
            onClick={() => {
              setLoadError(false)
              loadQuran()
                .then((q) => setData(q))
                .catch(() => setLoadError(true))
            }}
          >
            حاول تاني
          </button>
        </section>
      )}

      {!data && !loadError && (
        <section className="card">
          <p className="muted">جاري تحميل المصحف...</p>
        </section>
      )}

      {data && stored && view.kind === 'home' && (
        <>
          <section className="card wird-card">
            <h2 className="card-title">📖 ورد اليوم</h2>
            {flat.length > 0 && (
              <>
                <p className="wird-range">
                  {wirdDone
                    ? `خلصت ورد اليوم ✓ — ${wirdReadCount} آية`
                    : `من ${ayahLabel(wirdStart)} إلى ${ayahLabel(wirdEnd)}`}
                </p>
                <p className="muted small">
                  {wirdDone
                    ? `الورد الجديد بيبدأ تلقائيًا بكرة من ${ayahLabel(
                        Math.min(wirdEnd + 1, flat.length - 1),
                      )}.`
                    : `قرأت ${wirdReadCount} من ${stored.target} آيات.`}
                </p>
                <div className="progress quran-progress" aria-hidden="true">
                  <span
                    style={{
                      width: `${Math.min(
                        100,
                        (wirdReadCount / Math.max(1, stored.target)) * 100,
                      )}%`,
                    }}
                  />
                </div>
                <div className="row">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => openSurah(flat[wirdStart].surah, wirdStart)}
                  >
                    {wirdDone ? 'افتح الورد' : 'اقرأ الورد'}
                  </button>
                  {wirdDone && (
                    <button
                      type="button"
                      className="btn"
                      onClick={newWirdRound}
                    >
                      ابدأ ورد جديد من مكان التوقف
                    </button>
                  )}
                </div>
                <div className="row quran-dl-row">
                  <button
                    type="button"
                    className="btn"
                    disabled={Boolean(download)}
                    onClick={() =>
                      void downloadIndices(wirdIndices, 'ورد اليوم')
                    }
                  >
                    ⬇ حمّل ورد اليوم للاستماع بدون نت
                  </button>
                  {wirdIndices.length > 0 &&
                    wirdIndices.every((i) =>
                      cached.has(
                        ayahAudioUrl(flat[i].surah, flat[i].ayah),
                      ),
                    ) && (
                      <button
                        type="button"
                        className="btn small"
                        disabled={Boolean(download)}
                        onClick={() =>
                          void removeDownload(wirdIndices, 'ورد اليوم')
                        }
                      >
                        حذف التحميل
                      </button>
                    )}
                </div>
                <label className="wird-target">
                  آيات الورد في اليوم
                  <select
                    value={String(stored.target)}
                    onChange={(e) => changeTarget(Number(e.target.value))}
                  >
                    {WIRD_TARGETS.map((t) => (
                      <option key={t} value={t}>
                        {t} آية
                      </option>
                    ))}
                  </select>
                </label>
              </>
            )}
          </section>

          {stored.bookmark && (
            <section className="card">
              <h2 className="card-title">🔖 متابعة القراءة</h2>
              <p className="wird-range">
                آخر مكان وقفت عنده: {ayahLabel(ayahIndex(starts, stored.bookmark))}
              </p>
              <button
                type="button"
                className="btn"
                onClick={() => {
                  const idx = ayahIndex(starts, stored.bookmark!)
                  if (idx >= 0) openSurah(stored.bookmark!.surah, idx)
                }}
              >
                كمّل من هنا
              </button>
            </section>
          )}

          <section className="card">
            <h2 className="card-title">🔔 تنبيه ورد اليوم</h2>
            <p className="muted small">
              هيفكّرك كل يوم في نفس الوقت تقرأ وردك. الإشعار بيوصلك حتى
              والتطبيق مقفول، بشرط تكون مفعّل الإشعارات على الجهاز ده.
            </p>
            <label className="inline-check">
              <input
                type="checkbox"
                checked={stored.notifyWird}
                onChange={(e) =>
                  void applyReminder(e.target.checked, stored.wirdTime)
                }
              />
              فعّل تنبيه ورد اليوم
            </label>
            <label className="wird-target">
              الوقت
              <input
                type="time"
                dir="ltr"
                value={stored.wirdTime}
                disabled={!stored.notifyWird}
                onChange={(e) =>
                  void applyReminder(stored.notifyWird, e.target.value)
                }
              />
            </label>
            {reminderMsg && <p className="muted small">{reminderMsg}</p>}
          </section>

          <section className="card">
            <h2 className="card-title">📚 السور</h2>
            <input
              type="search"
              className="quran-search"
              placeholder="دوّر على سورة بالاسم أو الرقم"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {totalCached > 0 && (
              <p className="muted small">
                محمّل للاستماع بدون نت: {totalCached} آية
                {!online ? ' · النت مقفول دلوقتي' : ''}
              </p>
            )}
            {!online && totalCached === 0 && (
              <p className="warn-box small">
                مفيش نت ومفيش تحميلات. اتصل بالنت مرة وحمّل السور اللي عايز
                تسمعها.
              </p>
            )}
            <ul className="surah-list">
              {filteredSurahs.map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    className="surah-row"
                    onClick={() => openSurah(s.id)}
                  >
                    <span className="surah-num">{s.id}</span>
                    <span className="surah-main">
                      <span className="surah-name">
                        سورة {s.name}
                        {surahDownloaded[s.id - 1] && (
                          <span className="surah-badge">✓ محمّلة</span>
                        )}
                      </span>
                      <span className="surah-meta">
                        {surahTypeLabel(s.type)} · {s.total_verses} آية
                      </span>
                    </span>
                    {(s.id === stored.lastSurah || stored.bookmark?.surah === s.id) && (
                      <span className="surah-badge gold">🔖</span>
                    )}
                  </button>
                </li>
              ))}
              {filteredSurahs.length === 0 && (
                <li className="muted small">مفيش سورة بالاسم ده.</li>
              )}
            </ul>
          </section>
        </>
      )}

      {data && stored && view.kind === 'surah' && currentSurah && (
        <>
          <section className="card surah-head">
            <p className="surah-meta center">
              {surahTypeLabel(currentSurah.type)} · {currentSurah.total_verses}{' '}
              آية · ترتيبها {currentSurah.id}
            </p>
            <div className="row center-row">
              {playing !== null && flat[playing]?.surah === currentSurah.id ? (
                <button
                  type="button"
                  className="btn primary"
                  onClick={stopAudio}
                >
                  ⏹ إيقاف التلاوة
                </button>
              ) : (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => void playIndex(surahIndices[0], true)}
                >
                  ▶ تشغيل السورة
                </button>
              )}
              {surahDownloaded[currentSurah.id - 1] ? (
                <button
                  type="button"
                  className="btn small"
                  disabled={Boolean(download)}
                  onClick={() =>
                    void removeDownload(surahIndices, `سورة ${currentSurah.name}`)
                  }
                >
                  ✓ محمّلة — حذف التحميل
                </button>
              ) : (
                <button
                  type="button"
                  className="btn"
                  disabled={Boolean(download)}
                  onClick={() =>
                    void downloadIndices(surahIndices, `سورة ${currentSurah.name}`)
                  }
                >
                  ⬇ حمّل السورة للاستماع بدون نت
                </button>
              )}
            </div>
            <p className="muted small center">
              التلاوة: {RECITER_NAME} · لو حمّلت السورة هتشتغل بدون نت.
            </p>
          </section>

          {surahHasBasmala(currentSurah.id) && (
            <p className="basmala">{basmala}</p>
          )}

          <section className="ayah-list">
            {currentSurah.verses.map((v, i) => {
              const index = surahIndices[i]
              const a = flat[index]
              if (!a) return null
              const isPlaying = playing === index
              const isBookmark =
                stored.bookmark?.surah === a.surah &&
                stored.bookmark?.ayah === a.ayah
              const isWird = index >= wirdStart && index <= wirdEnd
              const isRead = readSet.has(index)
              const isCached = cached.has(ayahAudioUrl(a.surah, a.ayah))
              return (
                <article
                  key={index}
                  id={`ayah-${index}`}
                  className={`ayah${isPlaying ? ' playing' : ''}${
                    isBookmark ? ' bookmarked' : ''
                  }${isWird ? ' wird' : ''}${isRead ? ' read' : ''}`}
                >
                  <p className="ayah-text">{a.text}</p>
                  <div className="ayah-actions">
                    <button
                      type="button"
                      className="ayah-btn"
                      onClick={() =>
                        isPlaying
                          ? stopAudio()
                          : void playIndex(index, false)
                      }
                    >
                      {isPlaying ? '⏹ إيقاف' : '▶ تلاوة'}
                    </button>
                    <button
                      type="button"
                      className="ayah-btn"
                      onClick={() => setBookmark(index)}
                    >
                      {isBookmark ? '🔖 محفوظ' : '🔖 حفظ'}
                    </button>
                    {isWird && !isRead && (
                      <button
                        type="button"
                        className="ayah-btn done"
                        onClick={() => markRead(index)}
                      >
                        ✓ تم
                      </button>
                    )}
                    {isWird && isRead && (
                      <span className="ayah-tag">✓ من ورد اليوم</span>
                    )}
                    {isCached && <span className="ayah-tag">⬇ محمّلة</span>}
                    <span className="ayah-num">{a.ayah}</span>
                  </div>
                </article>
              )
            })}
          </section>

          <div className="row center-row surah-nav">
            {currentSurah.id > 1 && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  stopAudio()
                  openSurah(currentSurah.id - 1)
                  window.scrollTo({ top: 0 })
                }}
              >
                › السورة السابقة
              </button>
            )}
            {currentSurah.id < 114 && (
              <button
                type="button"
                className="btn"
                onClick={() => {
                  stopAudio()
                  openSurah(currentSurah.id + 1)
                  window.scrollTo({ top: 0 })
                }}
              >
                السورة التالية ‹
              </button>
            )}
          </div>
        </>
      )}

      {download && (
        <div className="quran-dl-bar" role="status">
          <span>
            جاري تحميل {download.label}: {download.done} / {download.total}
          </span>
          <button
            type="button"
            className="btn small"
            onClick={() => {
              cancelDlRef.current = true
            }}
          >
            إلغاء
          </button>
        </div>
      )}

      {message && (
        <div className="quran-toast" role="status">
          {message}
        </div>
      )}
    </main>
  )
}
