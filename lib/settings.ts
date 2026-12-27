import { isMethodKey, type MethodKey } from './prayer'

export type FastingReminderMode = 'evening' | 'late' | 'before_fajr'

export const ADHAN_SOUND_KEYS = [
  'makkah',
  'madinah',
  'abdulbasit',
  'minshawi',
  'alafasy',
  'husary',
  'none',
] as const

export type AdhanSoundKey = (typeof ADHAN_SOUND_KEYS)[number]

export const ADHAN_SOUND_LABELS: Record<AdhanSoundKey, string> = {
  makkah: 'الحرم المكي',
  madinah: 'الحرم المدني',
  abdulbasit: 'الشيخ عبد الباسط عبد الصمد',
  minshawi: 'الشيخ محمد صديق المنشاوي',
  alafasy: 'الشيخ مشاري راشد العفاسي',
  husary: 'الشيخ محمود خليل الحصري',
  none: 'بدون صوت',
}

export type ReminderRepeat = 'once' | 'daily' | 'weekly'

// A personal alarm inside the app (for meetings, appointments, medicine...).
export type Reminder = {
  id: string
  title: string
  // 24-hour time, "HH:MM".
  time: string
  repeat: ReminderRepeat
  // Civil date "YYYY-MM-DD", used when repeat is "once".
  date: string
  // Weekdays 0 (Sunday) .. 6 (Saturday), used when repeat is "weekly".
  days: number[]
  leadMinutes: number
  // Play the alarm sound inside the app when the app is open.
  sound: boolean
  enabled: boolean
}

export const REMINDER_REPEAT_LABELS: Record<ReminderRepeat, string> = {
  once: 'مرة واحدة',
  daily: 'كل يوم',
  weekly: 'أيام محددة',
}

// Index matches Date.getDay().
export const WEEKDAY_LABELS = [
  'الأحد',
  'الاثنين',
  'الثلاثاء',
  'الأربعاء',
  'الخميس',
  'الجمعة',
  'السبت',
]

export const REMINDER_LEAD_OPTIONS = [0, 5, 10, 15, 30, 60]
export const MAX_REMINDERS = 30

// What the reminder scheduler needs to know (stored per device on the server).
export type ScheduleSettings = {
  latitude: number
  longitude: number
  timezone: string
  method: MethodKey
  adhanBeforeMinutes: number
  notifyAdhan: boolean
  notifyPrayerTime: boolean
  notifyFasting: boolean
  notifyDhikr: boolean
  notifyDuha: boolean
  notifyQiyam: boolean
  // Daily Quran wird reminder (the "ورد اليوم" in the Mushaf page).
  notifyWird: boolean
  // 24-hour time, "HH:MM".
  wirdTime: string
  fastingReminder: FastingReminderMode
  adhanSound: AdhanSoundKey
  reminders: Reminder[]
}

// Full settings of one device. They are kept on the device and, when push
// notifications are on, a copy is stored on the server for the scheduler.
export type AppSettings = ScheduleSettings & { city: string }

export const MINUTE_OPTIONS = [0, 5, 10, 15, 20, 30]

export const FASTING_REMINDER_LABELS: Record<FastingReminderMode, string> = {
  evening: 'الساعة ٨ مساءً قبل اليوم',
  late: 'الساعة ١٠ مساءً قبل اليوم',
  before_fajr: 'قبل الفجر بساعة (وقت السحور)',
}

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/

export function isValidTimeZone(tz: string): boolean {
  if (!tz) return false
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function isAdhanSoundKey(value: string): value is AdhanSoundKey {
  return (ADHAN_SOUND_KEYS as readonly string[]).includes(value)
}

function sanitizeReminders(input: unknown): Reminder[] {
  if (!Array.isArray(input)) return []
  const out: Reminder[] = []
  const seenIds = new Set<string>()
  for (const item of input) {
    if (out.length >= MAX_REMINDERS) break
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>

    const id =
      typeof o.id === 'string'
        ? o.id.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 40)
        : ''
    const title = typeof o.title === 'string' ? o.title.trim().slice(0, 80) : ''
    const time = typeof o.time === 'string' && TIME_RE.test(o.time) ? o.time : ''
    if (!id || !title || !time || seenIds.has(id)) continue

    const repeat: ReminderRepeat =
      o.repeat === 'daily' || o.repeat === 'weekly' ? o.repeat : 'once'
    const date =
      typeof o.date === 'string' && DATE_RE.test(o.date) ? o.date : ''
    if (repeat === 'once' && !date) continue

    const rawDays = Array.isArray(o.days) ? o.days : []
    const days = Array.from(
      new Set(
        rawDays
          .map((d) => Number(d))
          .filter((d) => Number.isInteger(d) && d >= 0 && d <= 6),
      ),
    ).sort((a, b) => a - b)
    if (repeat === 'weekly' && days.length === 0) continue

    const rawLead = Number(o.leadMinutes)
    const leadMinutes = REMINDER_LEAD_OPTIONS.includes(rawLead) ? rawLead : 10

    seenIds.add(id)
    out.push({
      id,
      title,
      time,
      repeat,
      date: repeat === 'once' ? date : '',
      days: repeat === 'weekly' ? days : [],
      leadMinutes,
      sound: o.sound !== false,
      enabled: o.enabled !== false,
    })
  }
  return out
}

// Checks untrusted input (form, localStorage, API) and returns clean settings.
export function sanitizeSettings(input: unknown): AppSettings | null {
  if (!input || typeof input !== 'object') return null
  const o = input as Record<string, unknown>

  const latitude = Number(o.latitude)
  const longitude = Number(o.longitude)
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) return null
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return null
  }

  const rawTz = typeof o.timezone === 'string' ? o.timezone : ''
  const timezone = isValidTimeZone(rawTz) ? rawTz : 'Africa/Cairo'

  const rawMethod = typeof o.method === 'string' ? o.method : ''
  const method: MethodKey = isMethodKey(rawMethod) ? rawMethod : 'egyptian'

  const rawMinutes = Number(o.adhanBeforeMinutes)
  const adhanBeforeMinutes = MINUTE_OPTIONS.includes(rawMinutes)
    ? rawMinutes
    : 10

  const rawFasting = typeof o.fastingReminder === 'string' ? o.fastingReminder : ''
  const fastingReminder: FastingReminderMode =
    rawFasting === 'late' || rawFasting === 'before_fajr' ? rawFasting : 'evening'

  const rawSound = typeof o.adhanSound === 'string' ? o.adhanSound : ''
  const adhanSound: AdhanSoundKey = isAdhanSoundKey(rawSound)
    ? rawSound
    : 'makkah'

  return {
    latitude,
    longitude,
    city: typeof o.city === 'string' ? o.city.slice(0, 80).trim() : '',
    timezone,
    method,
    adhanBeforeMinutes,
    notifyAdhan: o.notifyAdhan !== false,
    notifyPrayerTime: o.notifyPrayerTime !== false,
    notifyFasting: o.notifyFasting !== false,
    notifyDhikr: o.notifyDhikr !== false,
    notifyDuha: o.notifyDuha !== false,
    notifyQiyam: o.notifyQiyam !== false,
    notifyWird: o.notifyWird !== false,
    wirdTime:
      typeof o.wirdTime === 'string' && TIME_RE.test(o.wirdTime)
        ? o.wirdTime
        : '20:00',
    fastingReminder,
    adhanSound,
    reminders: sanitizeReminders(o.reminders),
  }
}
