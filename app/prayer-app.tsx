'use client'

import Link from 'next/link'
import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from 'react'
import AlarmOverlay, { type ActiveAlarm } from './alarm-overlay'
import CalendarSheet from './calendar-sheet'
import QiblaCard from './qibla-card'
import { adhanSoundUrl } from '@/lib/adhan'
import {
  addDaysCivil,
  civilWeekday,
  getHijriDate,
  localCivilDate,
  zonedTimeToUtc,
  type CivilDate,
} from '@/lib/hijri'
import {
  computePrayerTimes,
  METHODS,
  PRAYER_LABELS,
  PRAYERS,
  type PrayerKey,
} from '@/lib/prayer'
import {
  clockText,
  duhaTime,
  fastingReason,
  formatHHMM,
  getDueEvents,
  qiyamStart,
} from '@/lib/schedule'
import {
  ADHAN_SOUND_KEYS,
  ADHAN_SOUND_LABELS,
  FASTING_REMINDER_LABELS,
  MAX_REMINDERS,
  MINUTE_OPTIONS,
  REMINDER_LEAD_OPTIONS,
  REMINDER_REPEAT_LABELS,
  WEEKDAY_LABELS,
  isValidTimeZone,
  sanitizeSettings,
  type AdhanSoundKey,
  type AppSettings,
  type FastingReminderMode,
  type Reminder,
  type ReminderRepeat,
} from '@/lib/settings'
import {
  chimeKindFor,
  chimeSoundUrl,
  playSound,
  unlockAudio,
} from '@/lib/sound'
import { buildWidgetScript } from '@/lib/widget-script'

const STORAGE_KEY = 'prayer-app-settings-v1'
const INSTALL_DISMISS_KEY = 'prayer-app-install-dismissed-v1'

type Message = { ok: boolean; text: string } | null

type PushStatus =
  | 'loading'
  | 'unsupported'
  | 'disabled'
  | 'enabled'
  | 'denied'

type FastingItem = {
  key: string
  hijriLabel: string
  gregLabel: string
  reason: string
  isToday: boolean
}

const PRAYER_ICONS: Record<PrayerKey, string> = {
  fajr: '🌄',
  dhuhr: '☀️',
  asr: '🌤️',
  maghrib: '🌇',
  isha: '🌙',
}

function formatTime(date: Date, timeZone: string): string {
  return clockText(date, timeZone)
}

function countdownText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  if (h > 0) return `${h} ساعة و${m} دقيقة`
  if (m > 0) return `${m} دقيقة و${s} ثانية`
  return `${s} ثانية`
}

function loadStoredSettings(): AppSettings | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    return sanitizeSettings(JSON.parse(raw))
  } catch {
    return null
  }
}

function storeSettings(settings: AppSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
  } catch {
    // storage may be blocked (private mode); the app still works in memory
  }
}

function deviceTimeZone(): string {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone
  return isValidTimeZone(tz) ? tz : 'Africa/Cairo'
}

function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const rawData = atob(base64)
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length))
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.charCodeAt(i)
  }
  return outputArray
}

async function getActiveSubscription(): Promise<PushSubscription | null> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null
  try {
    const reg = await navigator.serviceWorker.getRegistration('/')
    return reg ? await reg.pushManager.getSubscription() : null
  } catch {
    return null
  }
}

function makeId(): string {
  try {
    if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
      return crypto.randomUUID().replace(/-/g, '').slice(0, 16)
    }
  } catch {
    // fall through to the random id below
  }
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
}

function todayCivilString(tz: string, now: Date): string {
  const c = localCivilDate(now, tz)
  return `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`
}

// Civil date + time of `date` in the given time zone: "YYYY-MM-DDTHH:MM".
function localDateTimeString(date: Date, tz: string): string {
  const parts = new Intl.DateTimeFormat('en-CA-u-nu-latn', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) =>
    parts.find((p) => p.type === type)?.value ?? '00'
  return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`
}

function reminderWhenText(r: Reminder, tz: string): string {
  const time = formatHHMM(r.time)
  if (r.repeat === 'daily') return `كل يوم — ${time}`
  if (r.repeat === 'weekly') {
    const days = r.days.map((d) => WEEKDAY_LABELS[d]).join('، ')
    return `${days} — ${time}`
  }
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(r.date)
  if (!m) return time
  const noon = zonedTimeToUtc(Number(m[1]), Number(m[2]), Number(m[3]), 12, 0, tz)
  const dateText = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: tz,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(noon)
  return `${dateText} — ${time}`
}

// The next fasting days (obligatory or recommended) starting from today.
function buildFastingDays(
  settings: AppSettings,
  today: CivilDate,
): FastingItem[] {
  const tz = settings.timezone
  const weekdayFmt = new Intl.DateTimeFormat('ar-EG', {
    timeZone: tz,
    weekday: 'long',
  })
  const gregFmt = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: tz,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })
  const items: FastingItem[] = []
  for (let i = 0; i < 75 && items.length < 8; i++) {
    const day = addDaysCivil(today, i)
    const reason = fastingReason(day, tz)
    if (!reason) continue
    const noon = zonedTimeToUtc(day.year, day.month, day.day, 12, 0, tz)
    const hijri = getHijriDate(noon, tz)
    items.push({
      key: `${day.year}-${day.month}-${day.day}`,
      hijriLabel: `${weekdayFmt.format(noon)} ${hijri.day} ${hijri.monthName} ${hijri.year} هـ`,
      gregLabel: gregFmt.format(noon),
      reason,
      isToday: i === 0,
    })
  }
  return items
}

export default function PrayerApp() {
  const [loaded, setLoaded] = useState(false)
  const [now, setNow] = useState<Date | null>(null)
  const [settings, setSettings] = useState<AppSettings | null>(null)
  const [origin, setOrigin] = useState('')
  const [device, setDevice] = useState<{
    ios: boolean
    standalone: boolean
  } | null>(null)
  const [installDismissed, setInstallDismissed] = useState(false)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [calendarOpen, setCalendarOpen] = useState(false)
  // Sections that are opened by a click on their title.
  const [openSections, setOpenSections] = useState({
    qibla: false,
    fasting: false,
    alarms: false,
    widget: false,
  })

  // Form fields (also used when editing saved settings)
  const [latitude, setLatitude] = useState('')
  const [longitude, setLongitude] = useState('')
  const [city, setCity] = useState('')
  const [timezone, setTimezone] = useState('')
  const [method, setMethod] = useState('egyptian')
  const [minutes, setMinutes] = useState(10)
  const [notifyAdhan, setNotifyAdhan] = useState(true)
  const [notifyPrayerTime, setNotifyPrayerTime] = useState(true)
  const [notifyFasting, setNotifyFasting] = useState(true)
  const [notifyDhikr, setNotifyDhikr] = useState(true)
  const [notifyDuha, setNotifyDuha] = useState(true)
  const [notifyQiyam, setNotifyQiyam] = useState(true)
  const [fastingReminder, setFastingReminder] =
    useState<FastingReminderMode>('evening')
  const [adhanSound, setAdhanSound] = useState<AdhanSoundKey>('makkah')
  const [soundMessage, setSoundMessage] = useState('')
  const [geoMessage, setGeoMessage] = useState('')
  const [locating, setLocating] = useState(false)
  const [saving, setSaving] = useState(false)
  const [saveMessage, setSaveMessage] = useState<Message>(null)

  // Personal alarms (المنبه)
  const [remTitle, setRemTitle] = useState('')
  const [remTime, setRemTime] = useState('20:00')
  const [remRepeat, setRemRepeat] = useState<ReminderRepeat>('once')
  const [remDate, setRemDate] = useState('')
  const [remDays, setRemDays] = useState<number[]>([0])
  const [remLead, setRemLead] = useState(10)
  const [remSoundOn, setRemSoundOn] = useState(true)
  const [remBusy, setRemBusy] = useState(false)
  const [remMessage, setRemMessage] = useState<Message>(null)

  // In-app ringing alarm
  const [alarm, setAlarm] = useState<ActiveAlarm | null>(null)
  const firedRef = useRef<Set<string>>(new Set())
  const settingsRef = useRef<AppSettings | null>(null)
  const alarmRef = useRef<ActiveAlarm | null>(null)

  // iPhone widget script
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')

  // Push notifications
  const [pushStatus, setPushStatus] = useState<PushStatus>('loading')
  const [pushBusy, setPushBusy] = useState(false)
  const [pushMessage, setPushMessage] = useState('')
  const [vapidPublicKey, setVapidPublicKey] = useState('')
  const [serverStorageOk, setServerStorageOk] = useState<boolean | null>(null)
  const [testBusy, setTestBusy] = useState(false)
  const [testMessage, setTestMessage] = useState<Message>(null)

  useEffect(() => {
    const stored = loadStoredSettings()
    const tz = stored ? stored.timezone : deviceTimeZone()
    if (stored) {
      setSettings(stored)
      setLatitude(String(stored.latitude))
      setLongitude(String(stored.longitude))
      setCity(stored.city)
      setTimezone(stored.timezone)
      setMethod(stored.method)
      setMinutes(stored.adhanBeforeMinutes)
      setNotifyAdhan(stored.notifyAdhan)
      setNotifyPrayerTime(stored.notifyPrayerTime)
      setNotifyFasting(stored.notifyFasting)
      setNotifyDhikr(stored.notifyDhikr)
      setNotifyDuha(stored.notifyDuha)
      setNotifyQiyam(stored.notifyQiyam)
      setFastingReminder(stored.fastingReminder)
      setAdhanSound(stored.adhanSound)
      setSettingsOpen(false)
    } else {
      setTimezone(tz)
      setSettingsOpen(true)
    }
    const d = new Date()
    setRemDate(todayCivilString(tz, d))
    setRemDays([civilWeekday(localCivilDate(d, tz))])
    setOrigin(window.location.origin)
    setNow(d)
    setLoaded(true)
    const id = setInterval(() => setNow(new Date()), 1000)
    return () => clearInterval(id)
  }, [])

  // iPhone / installed-app detection (for the install guide and push hints)
  useEffect(() => {
    const ua = navigator.userAgent
    const ios =
      /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
    const standalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (navigator as Navigator & { standalone?: boolean }).standalone === true
    setDevice({ ios, standalone })
    try {
      setInstallDismissed(localStorage.getItem(INSTALL_DISMISS_KEY) === '1')
    } catch {
      // ignore blocked storage
    }
  }, [])

  // One tap anywhere unlocks in-app audio on iPhone.
  useEffect(() => {
    const unlock = () => unlockAudio()
    window.addEventListener('pointerdown', unlock, { once: true })
    window.addEventListener('keydown', unlock, { once: true })
    return () => {
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
    }
  }, [])

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  useEffect(() => {
    alarmRef.current = alarm
  }, [alarm])

  // Ring inside the app when a prayer, a reminder or a personal alarm is due.
  useEffect(() => {
    if (!settings || !now) return
    const events = getDueEvents(settings, now)
    for (const event of events) {
      if (Math.abs(now.getTime() - event.at) > 45_000) continue
      if (firedRef.current.has(event.key)) continue
      firedRef.current.add(event.key)
      if (firedRef.current.size > 200) {
        firedRef.current = new Set(
          Array.from(firedRef.current).slice(-80),
        )
      }
      if (!event.sound) continue
      const isPrayer = event.kind === 'adhan' || event.kind === 'prayer'
      const soundUrl = isPrayer
        ? adhanSoundUrl(settings.adhanSound)
        : chimeSoundUrl(chimeKindFor(event.kind))
      if (!soundUrl) continue
      setAlarm({
        key: event.key,
        title: event.title,
        body: event.body,
        clock: clockText(new Date(event.at), settings.timezone),
        url: event.url,
        soundUrl,
        loop: !isPrayer,
      })
      break
    }
  }, [now, settings])

  // A push notification arrives while the app is running (open or in the
  // background): show the big popup and play the sound of that type.
  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    const onMessage = (e: MessageEvent) => {
      const d = e.data as
        | {
            type?: string
            title?: string
            body?: string
            url?: string
            tag?: string
            kind?: string
          }
        | null
      if (!d || d.type !== 'push-alarm') return
      const title = d.title || 'تذكير'
      // The timer above may have opened the same popup a moment earlier.
      if (alarmRef.current && alarmRef.current.title === title) return
      const kind = d.kind || ''
      const isPrayer = kind === 'adhan' || kind === 'prayer'
      const adhanKey = settingsRef.current?.adhanSound ?? 'makkah'
      const soundUrl = isPrayer
        ? adhanSoundUrl(adhanKey)
        : chimeSoundUrl(chimeKindFor(kind))
      const minute = Math.floor(Date.now() / 60_000)
      const key = `push:${d.tag || kind || title}:${minute}`
      if (firedRef.current.has(key)) return
      firedRef.current.add(key)
      setAlarm({
        key,
        title,
        body: d.body || '',
        clock: clockText(
          new Date(),
          settingsRef.current?.timezone ?? deviceTimeZone(),
        ),
        url: d.url || '/',
        soundUrl,
        loop: !isPrayer,
      })
    }
    navigator.serviceWorker.addEventListener('message', onMessage)
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage)
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    async function check() {
      if (
        !('serviceWorker' in navigator) ||
        !('PushManager' in window) ||
        typeof Notification === 'undefined'
      ) {
        if (!cancelled) setPushStatus('unsupported')
        return
      }
      if (Notification.permission === 'denied') {
        if (!cancelled) setPushStatus('denied')
        return
      }
      const sub = await getActiveSubscription()
      if (!cancelled) setPushStatus(sub ? 'enabled' : 'disabled')
    }
    check()
    return () => {
      cancelled = true
    }
  }, [])

  // Read server push config (VAPID public key + storage status) at runtime.
  useEffect(() => {
    let cancelled = false
    async function loadConfig() {
      try {
        const res = await fetch('/api/push/config', { cache: 'no-store' })
        const data = (await res.json().catch(() => ({}))) as {
          publicKey?: unknown
          storageOk?: unknown
        }
        if (cancelled) return
        setVapidPublicKey(typeof data.publicKey === 'string' ? data.publicKey : '')
        setServerStorageOk(Boolean(data.storageOk))
      } catch {
        if (!cancelled) setServerStorageOk(null)
      }
    }
    void loadConfig()
    return () => {
      cancelled = true
    }
  }, [])

  // Fasting list only changes when the settings or the day change.
  const dayKey =
    now && settings
      ? (() => {
          const c = localCivilDate(now, settings.timezone)
          return `${settings.timezone}|${c.year}-${c.month}-${c.day}`
        })()
      : ''
  const fastingDays = useMemo(() => {
    if (!settings || !now) return []
    return buildFastingDays(settings, localCivilDate(now, settings.timezone))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings, dayKey])

  const nextFast = fastingDays[0]
  const fastingMeta = nextFast
    ? nextFast.isToday
      ? 'النهارده صيام'
      : nextFast.hijriLabel
    : 'مفيش أيام قريبة'

  function setOpenSection(
    key: keyof typeof openSections,
    open: boolean,
  ) {
    setOpenSections((prev) =>
      prev[key] === open ? prev : { ...prev, [key]: open },
    )
  }

  const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(
    origin,
  )

  const widgetScript = useMemo(() => {
    if (!settings || !origin) return ''
    const appUrl = isLocalOrigin ? 'https://your-app.vercel.app' : origin
    return buildWidgetScript({
      appUrl,
      latitude: settings.latitude,
      longitude: settings.longitude,
      timezone: settings.timezone,
      method: settings.method,
      city: settings.city || 'موقعك',
    })
  }, [settings, origin, isLocalOrigin])

  // Saves on the device and, when notifications are on, syncs to the server.
  async function persistSettings(next: AppSettings): Promise<boolean> {
    storeSettings(next)
    setSettings(next)
    const sub = await getActiveSubscription()
    if (!sub) return false
    try {
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), settings: next }),
      })
      return res.ok
    } catch {
      return false
    }
  }

  function locate() {
    if (!('geolocation' in navigator)) {
      setGeoMessage(
        'المتصفح ده مش بيدعم تحديد الموقع. اكتب خط العرض وخط الطول يدويًا.',
      )
      return
    }
    setLocating(true)
    setGeoMessage('جاري تحديد موقعك...')
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLatitude(pos.coords.latitude.toFixed(5))
        setLongitude(pos.coords.longitude.toFixed(5))
        setLocating(false)
        setGeoMessage('تم تحديد موقعك. اضغط حفظ الإعدادات.')
      },
      () => {
        setLocating(false)
        setGeoMessage(
          'مقدرناش نحدد موقعك. اسمح للمتصفح بالوصول للموقع، أو اكتب خط العرض وخط الطول يدويًا.',
        )
      },
      { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 },
    )
  }

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    const candidate = sanitizeSettings({
      latitude: latitude.trim() === '' ? NaN : Number(latitude),
      longitude: longitude.trim() === '' ? NaN : Number(longitude),
      city,
      timezone: timezone || deviceTimeZone(),
      method,
      adhanBeforeMinutes: minutes,
      notifyAdhan,
      notifyPrayerTime,
      notifyFasting,
      notifyDhikr,
      notifyDuha,
      notifyQiyam,
      notifyWird: settings?.notifyWird ?? true,
      wirdTime: settings?.wirdTime ?? '20:00',
      fastingReminder,
      adhanSound,
      reminders: settings?.reminders ?? [],
    })
    if (!candidate) {
      setSaveMessage({
        ok: false,
        text: 'حدد موقعك الأول (زرار تحديد موقعي أو الإحداثيات).',
      })
      return
    }

    setSaving(true)
    const synced = await persistSettings(candidate)
    setTimezone(candidate.timezone)
    setAdhanSound(candidate.adhanSound)
    setSaving(false)
    setSaveMessage({
      ok: true,
      text: synced
        ? 'تم حفظ الإعدادات، وهتوصلك التنبيهات حسب الإعدادات الجديدة.'
        : 'تم حفظ الإعدادات على الجهاز ده.',
    })
  }

  function previewAdhan() {
    const url = adhanSoundUrl(adhanSound)
    if (!url) {
      setSoundMessage('الصوت متقفل. اختار مؤذن لو عايز تسمع عينة.')
      return
    }
    setSoundMessage('بيشغّل عينة من صوت الأذان...')
    void playSound(url, { previewSeconds: 12 }).then((ok) => {
      setSoundMessage(
        ok
          ? 'شغّال. الصوت ده هيشتغل جوه التطبيق وقت الصلاة.'
          : 'مقدرناش نشغل الصوت. اتأكد إن النت شغال واضغط تاني.',
      )
    })
  }

  async function addReminder(e: FormEvent) {
    e.preventDefault()
    if (!settings) {
      setRemMessage({
        ok: false,
        text: 'احفظ موقعك وإعداداتك الأول، وبعدين أضف تنبيهات.',
      })
      return
    }
    const title = remTitle.trim()
    if (!title) {
      setRemMessage({ ok: false, text: 'اكتب اسم التنبيه (مثال: موعد الدكتور).' })
      return
    }
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(remTime)) {
      setRemMessage({ ok: false, text: 'اختار وقت التنبيه.' })
      return
    }
    if (remRepeat === 'once') {
      if (!remDate) {
        setRemMessage({ ok: false, text: 'اختار تاريخ التنبيه.' })
        return
      }
      const nowLocal = localDateTimeString(now ?? new Date(), settings.timezone)
      if (`${remDate}T${remTime}` <= nowLocal) {
        setRemMessage({
          ok: false,
          text: 'الوقت ده عدّى. اختار وقت جاي.',
        })
        return
      }
    }
    if (remRepeat === 'weekly' && remDays.length === 0) {
      setRemMessage({ ok: false, text: 'اختار يوم واحد على الأقل من الأيام.' })
      return
    }
    if (settings.reminders.length >= MAX_REMINDERS) {
      setRemMessage({
        ok: false,
        text: 'وصلت للحد الأقصى من التنبيهات. احذف تنبيه قديم الأول.',
      })
      return
    }

    const reminder: Reminder = {
      id: makeId(),
      title: title.slice(0, 80),
      time: remTime,
      repeat: remRepeat,
      date: remRepeat === 'once' ? remDate : '',
      days: remRepeat === 'weekly' ? [...remDays].sort((a, b) => a - b) : [],
      leadMinutes: remLead,
      sound: remSoundOn,
      enabled: true,
    }
    setRemBusy(true)
    const next: AppSettings = {
      ...settings,
      reminders: [...settings.reminders, reminder],
    }
    const synced = await persistSettings(next)
    setRemBusy(false)
    setRemTitle('')
    setRemMessage({
      ok: true,
      text: synced
        ? 'تمت إضافة التنبيه، وهيبعتلك إشعار في وقته.'
        : 'تمت إضافة التنبيه على الجهاز ده.',
    })
  }

  async function updateReminder(id: string, patch: Partial<Reminder>) {
    if (!settings) return
    const next: AppSettings = {
      ...settings,
      reminders: settings.reminders.map((r) =>
        r.id === id ? { ...r, ...patch } : r,
      ),
    }
    await persistSettings(next)
  }

  async function deleteReminder(id: string) {
    if (!settings) return
    if (!window.confirm('تحذف التنبيه ده؟')) return
    const next: AppSettings = {
      ...settings,
      reminders: settings.reminders.filter((r) => r.id !== id),
    }
    await persistSettings(next)
  }

  async function copyScript() {
    if (!widgetScript) return
    try {
      await navigator.clipboard.writeText(widgetScript)
      setCopyError('')
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopyError('مقدرناش ننسخ تلقائيًا. افتح الكود وانسخه باليد.')
    }
  }

  function downloadScript() {
    if (!widgetScript) return
    const blob = new Blob([widgetScript], {
      type: 'text/javascript;charset=utf-8',
    })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'prayer-widget.js'
    a.click()
    URL.revokeObjectURL(url)
  }

  function dismissInstallGuide() {
    setInstallDismissed(true)
    try {
      localStorage.setItem(INSTALL_DISMISS_KEY, '1')
    } catch {
      // ignore blocked storage
    }
  }

  async function enablePush() {
    if (!settings) {
      setPushMessage('احفظ موقعك وإعداداتك الأول، وبعدين فعّل الإشعارات.')
      return
    }
    let pk = vapidPublicKey
    let storageOk = serverStorageOk
    try {
      const cfgRes = await fetch('/api/push/config', { cache: 'no-store' })
      const cfg = (await cfgRes.json().catch(() => ({}))) as {
        publicKey?: unknown
        storageOk?: unknown
      }
      if (typeof cfg.publicKey === 'string') pk = cfg.publicKey
      storageOk = Boolean(cfg.storageOk)
      setVapidPublicKey(pk)
      setServerStorageOk(storageOk)
    } catch {
      // fall through and let the subscribe call report the real error
    }
    if (!pk) {
      setPushMessage(
        'مفتاح الإشعارات ناقص على Vercel: Settings → Environment Variables → أضف NEXT_PUBLIC_VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY → Redeploy.',
      )
      return
    }
    setPushBusy(true)
    setPushMessage('')
    setTestMessage(null)
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') {
        setPushStatus(permission === 'denied' ? 'denied' : 'disabled')
        setPushMessage('لازم تسمح بالإشعارات من المتصفح عشان توصلك التنبيهات.')
        return
      }
      const reg = await navigator.serviceWorker.register('/sw.js')
      await navigator.serviceWorker.ready
      let sub = await reg.pushManager.getSubscription()
      if (!sub) {
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(pk),
        })
      }
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), settings }),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: string }
      if (!res.ok) {
        setPushMessage(
          data.error === 'storage error'
            ? 'الإشعارات مش هتشتغل: تخزين Vercel Blob مش متوصل بالمشروع. وصّله وبعدين اعمل Redeploy.'
            : 'مقدرناش نفعل الإشعارات. جرّب تاني، ولو المشكلة فضلت اتأكد إن متغيرات VAPID موجودة على Vercel.',
        )
        return
      }
      setPushStatus('enabled')
      setPushMessage('تم تفعيل الإشعارات على الجهاز ده.')
    } catch {
      setPushMessage(
        'مقدرناش نفعل الإشعارات. على الآيفون: ضيف الموقع للشاشة الرئيسية الأول وجرّب تاني.',
      )
    } finally {
      setPushBusy(false)
    }
  }

  async function disablePush() {
    setPushBusy(true)
    setPushMessage('')
    setTestMessage(null)
    try {
      const sub = await getActiveSubscription()
      if (sub) {
        try {
          await fetch('/api/push/subscribe', {
            method: 'DELETE',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ endpoint: sub.endpoint }),
          })
        } catch {
          // the phone subscription is still removed below
        }
        await sub.unsubscribe()
      }
      setPushStatus('disabled')
      setPushMessage('تم إيقاف الإشعارات على الجهاز ده.')
    } catch {
      setPushMessage('حصلت مشكلة وإحنا بنوقف الإشعارات. جرّب تاني.')
    } finally {
      setPushBusy(false)
    }
  }

  async function sendTestPush() {
    setTestBusy(true)
    setTestMessage(null)
    try {
      const sub = await getActiveSubscription()
      if (!sub) {
        setTestMessage({
          ok: false,
          text: 'مفيش إشعارات مفعّلة على الجهاز ده. اضغط "فعّل الإشعارات" الأول.',
        })
        return
      }
      const res = await fetch('/api/push/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          endpoint: sub.endpoint,
          subscription: sub.toJSON(),
          settings,
        }),
      })
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean
        error?: string
      }
      if (res.ok && data.ok) {
        setTestMessage({ ok: true, text: 'تم إرسال الإشعار. استنى ثانية.' })
      } else if (data.error === 'vapid keys missing') {
        setTestMessage({
          ok: false,
          text: 'مفاتيح الإشعارات ناقصة على Vercel. اتأكد من متغيرات VAPID وبعدين اعمل Redeploy.',
        })
      } else if (data.error === 'server error' || data.error === 'storage error') {
        setTestMessage({
          ok: false,
          text: 'السيرفر مش قادر يحفظ الأجهزة. اتأكد إن Vercel Blob متوصل بالمشروع وبعدين اعمل Redeploy.',
        })
      } else {
        setTestMessage({
          ok: false,
          text: 'مقدرناش نبعت الإشعار. جرّب تفعّل الإشعارات تاني.',
        })
      }
    } catch {
      setTestMessage({ ok: false, text: 'مقدرناش نبعت الإشعار. جرّب تاني.' })
    } finally {
      setTestBusy(false)
    }
  }

  // Today's prayer times card
  let prayerCard: ReactNode = null
  if (now && settings) {
    const tz = settings.timezone
    const today = localCivilDate(now, tz)
    const tomorrow = addDaysCivil(today, 1)
    const timeFor = (day: CivilDate) =>
      computePrayerTimes(
        settings.latitude,
        settings.longitude,
        settings.method,
        day,
      )
    const todayTimes = timeFor(today)
    const tomorrowFajr = timeFor(tomorrow).fajr
    const yesterdayIsha = timeFor(addDaysCivil(today, -1)).isha
    const hijri = getHijriDate(now, tz)
    const weekday = new Intl.DateTimeFormat('ar-EG', {
      timeZone: tz,
      weekday: 'long',
    }).format(now)
    const gregorian = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
      timeZone: tz,
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    }).format(now)
    const list = PRAYERS.map((key) => ({
      key,
      label: PRAYER_LABELS[key],
      time: formatTime(todayTimes[key], tz),
      iso: todayTimes[key].toISOString(),
    }))
    const upcomingIdx = list.findIndex(
      (t) => new Date(t.iso).getTime() > now.getTime(),
    )
    const upcoming = upcomingIdx >= 0 ? list[upcomingIdx] : null
    const nextIso = upcoming ? upcoming.iso : tomorrowFajr.toISOString()
    const nextDate = new Date(nextIso)
    const nextLabel = upcoming ? upcoming.label : 'الفجر (بكرة)'
    const remaining = nextDate.getTime() - now.getTime()
    const prevDate =
      upcomingIdx > 0
        ? todayTimes[PRAYERS[upcomingIdx - 1]]
        : upcomingIdx === 0
          ? yesterdayIsha
          : todayTimes.isha
    const span = nextDate.getTime() - prevDate.getTime()
    const pct =
      span > 0
        ? Math.min(
            100,
            Math.max(0, ((now.getTime() - prevDate.getTime()) / span) * 100),
          )
        : 0
    const fastingTomorrow = fastingReason(tomorrow, tz)
    const duha = duhaTime(todayTimes)
    const qiyamAt = qiyamStart(now, settings).at

    prayerCard = (
      <section id="prayer" className="card hero">
        <div className="ornament">۞</div>
        <div className="date-head">
          <div className="hijri">
            {weekday}، {hijri.day} {hijri.monthName} {hijri.year} هـ
          </div>
          <div className="gregorian">{gregorian} م</div>
          <button
            type="button"
            className="btn calendar-open-btn"
            onClick={() => setCalendarOpen(true)}
          >
            📅 التقويم — شوف الشهر كله
          </button>
        </div>

        <div className="next-block">
          <span className="next-label">الصلاة القادمة</span>
          <div className="next-name">{nextLabel}</div>
          <div className="next-time">{formatTime(nextDate, tz)}</div>
          <span className="countdown-chip">باقي {countdownText(remaining)}</span>
          <div className="progress" aria-hidden="true">
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>

        <ul className="prayer-list">
          {list.map((t) => {
            const isNext = Boolean(upcoming && t.iso === nextIso)
            const passed = !isNext && new Date(t.iso).getTime() <= now.getTime()
            return (
              <Fragment key={t.key}>
                <li
                  className={`prayer-row${isNext ? ' next' : ''}${passed ? ' passed' : ''}`}
                >
                  <span className="prayer-name">
                    <span className="prayer-icon" aria-hidden="true">
                      {PRAYER_ICONS[t.key]}
                    </span>
                    {t.label}
                    {isNext && <span className="next-pill">القادمة</span>}
                  </span>
                  <span className="prayer-time">{t.time}</span>
                </li>
                {t.key === 'fajr' && (
                  <li className="prayer-row sunrise">
                    <span className="prayer-name">
                      <span className="prayer-icon" aria-hidden="true">
                        🌅
                      </span>
                      الشروق
                    </span>
                    <span>{formatTime(todayTimes.sunrise, tz)}</span>
                  </li>
                )}
              </Fragment>
            )
          })}
        </ul>

        <div className="extra-times">
          <span className="extra-chip">
            ☀️ الضحى: {formatTime(duha, tz)}
          </span>
          <span className="extra-chip">
            🌙 قيام الليل: {formatTime(qiyamAt, tz)}
          </span>
        </div>

        {fastingTomorrow && (
          <p className="banner">
            🌙 غدًا صيام: {fastingTomorrow}. متنساش تنوي الصيام.
          </p>
        )}
      </section>
    )
  }

  const iosNeedInstall = Boolean(device?.ios && !device.standalone)
  const showInstallGuide = Boolean(
    loaded && iosNeedInstall && !installDismissed,
  )
  const todayStr = settings && now ? todayCivilString(settings.timezone, now) : ''

  return (
    <>
      <main className="page">
        <header className="topbar">
          <div className="brand">
            <div className="brand-mark" aria-hidden="true">
              ۞
            </div>
            <div>
              <h1>مواعيد الصلاة</h1>
              <p className="brand-sub">
                {settings?.city
                  ? `📍 ${settings.city}`
                  : 'مواقيت الصلاة والأذكار'}
              </p>
            </div>
          </div>
          <div className="row topbar-links">
            <Link className="btn" href="/quran">
              📖 المصحف
            </Link>
            <Link className="btn" href="/duas">
              🤲 الأدعية
            </Link>
            <Link className="btn" href="/azkar">
              📿 الأذكار
            </Link>
          </div>
        </header>

        {showInstallGuide && (
          <section className="card install-card">
            <h2 className="card-title">📲 ثبّت التطبيق على الآيفون</h2>
            <ol>
              <li>افتح الموقع من متصفح Safari.</li>
              <li>
                اضغط زر المشاركة <strong>⬆️</strong> تحت.
              </li>
              <li>اختار «إضافة إلى الشاشة الرئيسية» ثم «إضافة».</li>
              <li>
                افتح التطبيق من الأيقونة الجديدة، واضغط «فعّل الإشعارات».
              </li>
            </ol>
            <p className="muted small">
              كده هيشتغل كتطبيق كامل، وتوصلك الإشعارات حتى لو مقفول (محتاج
              iOS 16.4 أو أحدث).
            </p>
            <button
              type="button"
              className="btn"
              onClick={dismissInstallGuide}
            >
              تمام، فهمت
            </button>
          </section>
        )}

        {!loaded || !now ? (
          <section className="card">
            <p className="muted">جاري التحميل...</p>
          </section>
        ) : (
          prayerCard
        )}

        {loaded && settings && now && (
          <QiblaCard
            latitude={settings.latitude}
            longitude={settings.longitude}
            open={openSections.qibla}
            onOpenChange={(open) => setOpenSection('qibla', open)}
          />
        )}

        {loaded && settings && now && (
          <section id="fasting" className="card fasting-card">
            <details
              className="accordion"
              open={openSections.fasting}
              onToggle={(e) => setOpenSection('fasting', e.currentTarget.open)}
            >
              <summary>
                <span className="acc-title">🌙 أيام الصيام الجاية</span>
                <span className="acc-meta">{fastingMeta}</span>
                <span className="acc-arrow" aria-hidden="true">
                  ▾
                </span>
              </summary>
              <div className="acc-body">
            <p className="muted small">
              رمضان فرض، والباقي أيام يُستحب فيها الصيام: الاثنين والخميس،
              والأيام البيض (13 و14 و15 بالهجري)، والست من شوال، وعرفة وتاسوعاء
              وعاشوراء، وأيام الأشهر الحرم (رجب ومحرم وذو القعدة وذو الحجة).
              أيام العيد وأيام التشريق مش داخلة.
            </p>
            {fastingDays.length > 0 ? (
              <ul className="fasting-list">
                {fastingDays.map((d) => (
                  <li key={d.key} className="fasting-row">
                    <div className="fasting-date">
                      <strong>{d.hijriLabel}</strong>
                      <span className="muted"> {d.gregLabel}</span>
                      {d.isToday && (
                        <span className="today-pill">النهارده</span>
                      )}
                    </div>
                    <div className="fasting-reason">{d.reason}</div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">مفيش أيام صيام في الفترة الجاية.</p>
            )}
              </div>
            </details>
          </section>
        )}

        {loaded && settings && now && (
          <section id="alarms" className="card alarms-card">
            <details
              className="accordion"
              open={openSections.alarms}
              onToggle={(e) => setOpenSection('alarms', e.currentTarget.open)}
            >
              <summary>
                <span className="acc-title">⏰ المنبه والتذكيرات</span>
                <span className="acc-meta">
                  {settings.reminders.length > 0
                    ? `${settings.reminders.length} تنبيه`
                    : 'مفيش تنبيهات'}
                </span>
                <span className="acc-arrow" aria-hidden="true">
                  ▾
                </span>
              </summary>
              <div className="acc-body">
            <p className="muted small">
              سجّل أي موعد (اجتماع، دكتور، حاجة مهمة) وهيفنّكرك بيه قبلها. لو
              التطبيق مفتوح هيرن بصوت، ولو مقفول هيوصلك إشعار — طول ما
              الإشعارات مفعّلة على الجهاز ده.
            </p>

            <form className="settings-form alarm-form" onSubmit={addReminder}>
              <div className="field-grid">
                <label>
                  اسم التنبيه
                  <input
                    type="text"
                    value={remTitle}
                    onChange={(e) => setRemTitle(e.target.value)}
                    placeholder="مثال: موعد الدكتور"
                    maxLength={80}
                  />
                </label>
                <label>
                  الوقت
                  <input
                    type="time"
                    dir="ltr"
                    value={remTime}
                    onChange={(e) => setRemTime(e.target.value)}
                  />
                </label>
              </div>

              <div className="field-grid">
                <label>
                  التكرار
                  <select
                    value={remRepeat}
                    onChange={(e) =>
                      setRemRepeat(e.target.value as ReminderRepeat)
                    }
                  >
                    {(
                      Object.keys(REMINDER_REPEAT_LABELS) as ReminderRepeat[]
                    ).map((key) => (
                      <option key={key} value={key}>
                        {REMINDER_REPEAT_LABELS[key]}
                      </option>
                    ))}
                  </select>
                </label>
                {remRepeat === 'once' && (
                  <label>
                    التاريخ
                    <input
                      type="date"
                      dir="ltr"
                      min={todayStr}
                      value={remDate}
                      onChange={(e) => setRemDate(e.target.value)}
                    />
                  </label>
                )}
                <label>
                  التذكير قبلها بـ
                  <select
                    value={String(remLead)}
                    onChange={(e) => setRemLead(Number(e.target.value))}
                  >
                    {REMINDER_LEAD_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m === 0 ? 'في نفس الوقت' : `قبلها ${m} دقيقة`}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              {remRepeat === 'weekly' && (
                <div className="weekdays" role="group" aria-label="أيام التكرار">
                  {WEEKDAY_LABELS.map((label, idx) => {
                    const active = remDays.includes(idx)
                    return (
                      <button
                        key={label}
                        type="button"
                        className={`day-chip${active ? ' active' : ''}`}
                        aria-pressed={active}
                        onClick={() =>
                          setRemDays((prev) =>
                            prev.includes(idx)
                              ? prev.filter((d) => d !== idx)
                              : [...prev, idx],
                          )
                        }
                      >
                        {label}
                      </button>
                    )
                  })}
                </div>
              )}

              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={remSoundOn}
                  onChange={(e) => setRemSoundOn(e.target.checked)}
                />
                صوت التنبيه جوه التطبيق
              </label>

              <div className="row">
                <button className="btn primary" type="submit" disabled={remBusy}>
                  {remBusy ? 'جاري الإضافة...' : '➕ أضف التنبيه'}
                </button>
                {remMessage && (
                  <span className={remMessage.ok ? 'ok' : 'err'}>
                    {remMessage.text}
                  </span>
                )}
              </div>
            </form>

            {settings.reminders.length > 0 ? (
              <ul className="reminder-list">
                {settings.reminders.map((r) => (
                  <li
                    key={r.id}
                    className={`reminder-row${r.enabled ? '' : ' off'}`}
                  >
                    <div className="reminder-main">
                      <strong>{r.title}</strong>
                      <span className="reminder-meta">
                        {reminderWhenText(r, settings.timezone)} ·{' '}
                        {r.leadMinutes > 0
                          ? `قبلها ${r.leadMinutes} دقيقة`
                          : 'في وقتها'}
                      </span>
                    </div>
                    <div className="reminder-actions">
                      <button
                        type="button"
                        className={`btn small sound-btn${r.sound ? ' on' : ''}`}
                        aria-pressed={r.sound}
                        title={
                          r.sound
                            ? 'اضغط عشان تقفل صوت التنبيه ده'
                            : 'اضغط عشان تشغل صوت التنبيه ده'
                        }
                        onClick={() =>
                          void updateReminder(r.id, { sound: !r.sound })
                        }
                      >
                        {r.sound ? '🔊 الصوت شغال' : '🔇 الصوت مقفول'}
                      </button>
                      <label className="switch">
                        <input
                          type="checkbox"
                          checked={r.enabled}
                          onChange={(e) =>
                            void updateReminder(r.id, {
                              enabled: e.target.checked,
                            })
                          }
                        />
                        <span>{r.enabled ? 'مفعّل' : 'موقوف'}</span>
                      </label>
                      <button
                        type="button"
                        className="btn small danger"
                        onClick={() => void deleteReminder(r.id)}
                      >
                        حذف
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted small">
                مفيش تنبيهات لسه. اضغط «أضف التنبيه» فوق عشان تضيف أول تنبيه.
              </p>
            )}
              </div>
            </details>
          </section>
        )}

        {loaded && (
          <section id="notify" className="card push-card">
            <h2 className="card-title">🔔 الإشعارات على الجهاز ده</h2>

            {iosNeedInstall && (
              <p className="warn-box">
                📲 على الآيفون: ضيف الموقع للشاشة الرئيسية الأول (من Safari: زر
                المشاركة ← «إضافة إلى الشاشة الرئيسية»)، وبعدين افتحه من
                الأيقونة وفعّل الإشعارات. محتاج iOS 16.4 أو أحدث.
              </p>
            )}

            {pushStatus === 'loading' && <p className="muted">جاري الفحص...</p>}

            {pushStatus === 'unsupported' && (
              <p className="muted">
                المتصفح ده مش بيدعم الإشعارات. على الآيفون: ضيف الموقع للشاشة
                الرئيسية، وبعدين افتحه من الأيقونة وفعّل الإشعارات.
              </p>
            )}

            {pushStatus === 'denied' && (
              <p className="err">
                الإشعارات متقفلة للموقع ده من إعدادات المتصفح. افتح إعدادات
                الموقع واسمح بالإشعارات، وبعدين ارجع هنا.
              </p>
            )}

            {(pushStatus === 'disabled' || pushStatus === 'enabled') && (
              <div className="row">
                {pushStatus === 'disabled' ? (
                  <button
                    type="button"
                    className="btn primary"
                    onClick={enablePush}
                    disabled={pushBusy}
                  >
                    {pushBusy ? 'جاري التفعيل...' : 'فعّل الإشعارات'}
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    onClick={disablePush}
                    disabled={pushBusy}
                  >
                    {pushBusy
                      ? 'جاري الإيقاف...'
                      : 'إيقاف الإشعارات على الجهاز ده'}
                  </button>
                )}
                <span className={pushStatus === 'enabled' ? 'ok' : 'muted'}>
                  {pushStatus === 'enabled'
                    ? 'الإشعارات مفعّلة ✓'
                    : 'الإشعارات متقفلة'}
                </span>
              </div>
            )}

            {pushMessage && <p className="muted">{pushMessage}</p>}
            {vapidPublicKey === '' && serverStorageOk !== null && (
              <p className="err small">
                ⚠️ مفتاح الإشعارات ناقص على Vercel. افتح Settings → Environment Variables وأضف
                NEXT_PUBLIC_VAPID_PUBLIC_KEY و VAPID_PRIVATE_KEY، وبعدين Redeploy.
              </p>
            )}
            {serverStorageOk === false && (
              <p className="err small">
                ⚠️ تخزين Vercel Blob مش متوصل. Vercel → Storage → Blob → Create → Connect to Project
                → Redeploy.
              </p>
            )}

            <div className="row">
              <button
                type="button"
                className="btn"
                onClick={sendTestPush}
                disabled={testBusy}
              >
                {testBusy ? 'جاري الإرسال...' : 'ابعت إشعار تجربة'}
              </button>
              {testMessage && (
                <span className={testMessage.ok ? 'ok' : 'err'}>
                  {testMessage.text}
                </span>
              )}
            </div>

            <p className="muted small">
              الإشعار بيوصلك مكتوب فيه المحتوى: اسم الصلاة ووقتها، نص تذكير
              الأذكار، سبب الصيام، وتفاصيل المنبه — مش محتاج تفتح التطبيق عشان
              تعرف. كل جهاز ليه إعداداته وإشعاراته لوحده، فلو هتستخدمه على
              موبايل والدتك: افتح الموقع على موبايلها، احفظ موقعها، واضغط
              «فعّل الإشعارات» من هناك.
            </p>
          </section>
        )}

        {loaded && (
          <section id="settings" className="card settings-card">
            <details
              className="accordion"
              open={settingsOpen}
              onToggle={(e) => setSettingsOpen(e.currentTarget.open)}
            >
              <summary>
                <span className="acc-title">
                  ⚙️ الإعدادات: الموقع والصلاة والصوت
                  {settings?.city ? ` — ${settings.city}` : ''}
                </span>
                <span className="acc-arrow" aria-hidden="true">
                  ▾
                </span>
              </summary>
              <form className="settings-form" onSubmit={handleSave}>
                {!settings && (
                  <p className="muted">
                    اضغط على الزرار واسمح للمتصفح بمعرفة موقعك، أو اكتب خط
                    العرض وخط الطول بنفسك.
                  </p>
                )}

                <h3 className="form-title">📍 الموقع</h3>
                <div className="row">
                  <button
                    type="button"
                    className="btn"
                    onClick={locate}
                    disabled={locating}
                  >
                    {locating ? 'جاري التحديد...' : '📍 حدد موقعي تلقائيًا'}
                  </button>
                  {geoMessage && <span className="muted">{geoMessage}</span>}
                </div>

                <div className="field-grid">
                  <label>
                    خط العرض
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      value={latitude}
                      onChange={(e) => setLatitude(e.target.value)}
                      placeholder="مثال: 30.0444"
                      dir="ltr"
                    />
                  </label>
                  <label>
                    خط الطول
                    <input
                      type="number"
                      step="any"
                      inputMode="decimal"
                      value={longitude}
                      onChange={(e) => setLongitude(e.target.value)}
                      placeholder="مثال: 31.2357"
                      dir="ltr"
                    />
                  </label>
                  <label>
                    المدينة (اختياري)
                    <input
                      type="text"
                      value={city}
                      onChange={(e) => setCity(e.target.value)}
                      placeholder="مثال: القاهرة"
                    />
                  </label>
                </div>

                <label>
                  طريقة حساب المواعيد
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value)}
                  >
                    {Object.entries(METHODS).map(([key, label]) => (
                      <option key={key} value={key}>
                        {label}
                      </option>
                    ))}
                  </select>
                </label>

                <h3 className="form-title">🕌 التنبيهات</h3>
                <div className="field-grid">
                  <label>
                    تنبيه قبل الأذان بـ
                    <select
                      value={String(minutes)}
                      onChange={(e) => setMinutes(Number(e.target.value))}
                    >
                      {MINUTE_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {m === 0 ? 'من غير تنبيه قبل الصلاة' : `${m} دقيقة`}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    وقت تذكير الصيام
                    <select
                      value={fastingReminder}
                      onChange={(e) =>
                        setFastingReminder(
                          e.target.value as FastingReminderMode,
                        )
                      }
                    >
                      {Object.entries(FASTING_REMINDER_LABELS).map(
                        ([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ),
                      )}
                    </select>
                  </label>
                </div>

                <fieldset className="checks">
                  <legend>أنواع التذكيرات</legend>
                  <label>
                    <input
                      type="checkbox"
                      checked={notifyAdhan}
                      onChange={(e) => setNotifyAdhan(e.target.checked)}
                    />
                    تذكير قبل كل صلاة (الأذان)
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={notifyPrayerTime}
                      onChange={(e) => setNotifyPrayerTime(e.target.checked)}
                    />
                    تذكير في وقت الصلاة
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={notifyFasting}
                      onChange={(e) => setNotifyFasting(e.target.checked)}
                    />
                    تذكير بأيام الصيام
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={notifyDhikr}
                      onChange={(e) => setNotifyDhikr(e.target.checked)}
                    />
                    أذكار الصباح (بعد الفجر) وأذكار المساء (بعد العصر)
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={notifyDuha}
                      onChange={(e) => setNotifyDuha(e.target.checked)}
                    />
                    صلاة الضحى (بعد الشروق بنص ساعة)
                  </label>
                  <label>
                    <input
                      type="checkbox"
                      checked={notifyQiyam}
                      onChange={(e) => setNotifyQiyam(e.target.checked)}
                    />
                    قيام الليل (أول الثلث الأخير من الليل)
                  </label>
                </fieldset>

                <h3 className="form-title">🔊 صوت الأذان جوه التطبيق</h3>
                <div className="sound-row">
                  <label>
                    المؤذن
                    <select
                      value={adhanSound}
                      onChange={(e) => {
                        setAdhanSound(e.target.value as AdhanSoundKey)
                        setSoundMessage('')
                      }}
                    >
                      {ADHAN_SOUND_KEYS.map((key) => (
                        <option key={key} value={key}>
                          {ADHAN_SOUND_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="btn"
                    onClick={previewAdhan}
                    disabled={adhanSound === 'none'}
                  >
                    ▶ اسمع عينة
                  </button>
                </div>
                {soundMessage && <p className="muted small">{soundMessage}</p>}
                <p className="muted small">
                  الصوت المختار بيرن جوه التطبيق لما يكون مفتوح أو شغال في
                  الخلفية: وقت الصلاة والتنبيه اللي قبلها بنفس صوت الأذان، وكل
                  تنبيه تاني (الأذكار، الضحى، قيام الليل، الصيام، ورد اليوم،
                  المنبه) ليه نغمة خاصة بيه. لما التطبيق يكون مقفول خالص،
                  الإشعار بيستخدم صوت الإشعار العادي بتاع الموبايل — ده حد
                  المتصفح نفسه مش إعداد في التطبيق.
                </p>

                <div className="row">
                  <button
                    className="btn primary"
                    type="submit"
                    disabled={saving}
                  >
                    {saving ? 'جاري الحفظ...' : 'حفظ الإعدادات'}
                  </button>
                  {saveMessage && (
                    <span className={saveMessage.ok ? 'ok' : 'err'}>
                      {saveMessage.text}
                    </span>
                  )}
                </div>
              </form>
            </details>
          </section>
        )}

        <section id="widget" className="card widget-card">
          <details
            className="accordion"
            open={openSections.widget}
            onToggle={(e) => setOpenSection('widget', e.currentTarget.open)}
          >
            <summary>
              <span className="acc-title">📱 ودجت الشاشة الرئيسية</span>
              <span className="acc-meta">آيفون</span>
              <span className="acc-arrow" aria-hidden="true">
                ▾
              </span>
            </summary>
            <div className="acc-body">
          <p className="muted small">
            عشان تشوف الصلاة القادمة والمواعيد على شاشة الآيفون من غير ما تفتح
            التطبيق، استخدم تطبيق <strong>Scriptable</strong> المجاني (من غير
            حساب). الودجت بيجيب المواعيد من نفس الموقع تلقائيًا وبيتحدث لوحده.
          </p>
          {settings ? (
            <>
              <ol className="steps">
                <li>نزّل تطبيق Scriptable المجاني من App Store.</li>
                <li>
                  افتح Scriptable، اضغط <strong>+</strong>، والصق الكود اللي
                  تحت، وسمّيه «مواعيد الصلاة».
                </li>
                <li>شغّل السكربت مرة واحدة عشان يسمح له بالنت.</li>
                <li>
                  اضغط مطولًا على الشاشة الرئيسية ← <strong>+</strong> ← اختار
                  Scriptable ← المقاس الوسط ← «إضافة الودجت».
                </li>
                <li>
                  اضغط مطولًا على الودجت ← «تحرير الودجت» ← اختار سكربت «مواعيد
                  الصلاة».
                </li>
              </ol>
              <details className="script-details">
                <summary>كود الودجت (جاهز بموقعك وبياناتك)</summary>
                <pre className="code-block" dir="ltr">
                  {widgetScript}
                </pre>
                <div className="row">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={copyScript}
                  >
                    {copied ? '✓ اتنسخ' : 'انسخ الكود'}
                  </button>
                  <button type="button" className="btn" onClick={downloadScript}>
                    نزّل الكود كملف
                  </button>
                </div>
                {copyError && <p className="err small">{copyError}</p>}
                {isLocalOrigin && (
                  <p className="warn-box small">
                    الرابط الحالي محلي (localhost). بعد ما ترفع الموقع على
                    Vercel، انسخ الكود تاني من هنا عشان يشتغل على الآيفون.
                  </p>
                )}
              </details>
            </>
          ) : (
            <p className="muted small">
              حدد موقعك واحفظ الإعدادات الأول، وبعدين كود الودجت الجاهز هيظهر
              هنا.
            </p>
          )}
            </div>
          </details>
        </section>

        <p className="muted small footer-note">
          تقويم أم القرى للتاريخ الهجري تقريبي، فممكن يفرق يوم في بداية الشهر.
          الإشعارات بتوصل حتى والتطبيق مقفول. الصوت المختار للأذان بيشتغل جوه
          التطبيق لما يكون مفتوح؛ إشعارات الآيفون بره التطبيق بتستخدم صوت
          الإشعار العادي.
        </p>
      </main>

      <nav className="bottom-nav" aria-label="أقسام التطبيق">
        <a href="#prayer">
          <span aria-hidden="true">🕌</span>
          الصلاة
        </a>
        <a href="#qibla" onClick={() => setOpenSection('qibla', true)}>
          <span aria-hidden="true">🧭</span>
          القبلة
        </a>
        <a href="#fasting" onClick={() => setOpenSection('fasting', true)}>
          <span aria-hidden="true">🌙</span>
          الصيام
        </a>
        <a href="#alarms" onClick={() => setOpenSection('alarms', true)}>
          <span aria-hidden="true">⏰</span>
          المنبه
        </a>
        <a href="#notify">
          <span aria-hidden="true">🔔</span>
          الإشعارات
        </a>
        <a href="#settings" onClick={() => setSettingsOpen(true)}>
          <span aria-hidden="true">⚙️</span>
          الإعدادات
        </a>
      </nav>

      {calendarOpen && settings && now && (
        <CalendarSheet
          settings={settings}
          now={now}
          onClose={() => setCalendarOpen(false)}
        />
      )}

      {alarm && (
        <AlarmOverlay alarm={alarm} onClose={() => setAlarm(null)} />
      )}
    </>
  )
}
