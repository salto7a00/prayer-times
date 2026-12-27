import {
  addDaysCivil,
  civilWeekday,
  getHijriDate,
  localCivilDate,
  zonedTimeToUtc,
  type CivilDate,
} from './hijri'
import {
  computePrayerTimes,
  PRAYER_LABELS,
  PRAYERS,
  type PrayerDates,
} from './prayer'
import type { Reminder, ScheduleSettings } from './settings'

export type { ScheduleSettings }

export type EventKind =
  | 'adhan'
  | 'prayer'
  | 'dhikr'
  | 'duha'
  | 'qiyam'
  | 'fast'
  | 'alarm'
  | 'wird'

export type PushEvent = {
  key: string
  title: string
  body: string
  url: string
  tag: string
  // Instant (epoch ms) of the reminder itself. The app uses it to ring only
  // at the exact moment when it is open.
  at: number
  kind: EventKind
  // Whether the alarm sound plays inside the app.
  sound: boolean
}

const MINUTE_MS = 60 * 1000
// Reminders are sent up to this much before their time (cron runs every 5 minutes).
const AHEAD_MS = 6 * MINUTE_MS
const PRAYER_BEHIND_MS = 6 * MINUTE_MS
const DHIKR_BEHIND_MS = 20 * MINUTE_MS
const EXTRA_BEHIND_MS = 30 * MINUTE_MS
const FASTING_BEHIND_MS = 60 * MINUTE_MS

// Duha prayer reminder: this long after sunrise.
const DUHA_AFTER_SUNRISE_MINUTES = 30
// "Before Fajr" fasting reminder: this long before Fajr on the fasting day.
const FASTING_BEFORE_FAJR_MINUTES = 60

// Months in which fasting is recommended (the four sacred months).
const SACRED_MONTHS: Record<number, string> = {
  1: 'محرم',
  7: 'رجب',
  11: 'ذو القعدة',
  12: 'ذو الحجة',
}

function isoDate(c: CivilDate): string {
  return `${c.year}-${String(c.month).padStart(2, '0')}-${String(c.day).padStart(2, '0')}`
}

function isDue(
  eventTime: Date,
  now: Date,
  behindMs: number = PRAYER_BEHIND_MS,
): boolean {
  const diff = eventTime.getTime() - now.getTime()
  return diff <= AHEAD_MS && diff >= -behindMs
}

function minutesText(n: number): string {
  if (n <= 1) return 'دقيقة واحدة'
  if (n === 2) return 'دقيقتين'
  if (n <= 10) return `${n} دقائق`
  return `${n} دقيقة`
}

// 12-hour clock text for a time of day, for example "3:45 م".
export function clockHHMM(hour: number, minute: number): string {
  const h12 = hour % 12 || 12
  const suffix = hour < 12 ? 'ص' : 'م'
  return `${h12}:${String(minute).padStart(2, '0')} ${suffix}`
}

// Formats a stored reminder time ("HH:MM", 24-hour) as "3:45 م".
export function formatHHMM(time: string): string {
  const [h, m] = time.split(':').map(Number)
  if (!Number.isFinite(h) || !Number.isFinite(m)) return time
  return clockHHMM(h, m)
}

// Local clock text of an instant in the given time zone, for example "5:16 ص".
export function clockText(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date)
}

// Why the given day is a day of fasting (obligatory or recommended),
// or null if it is not a fasting day or fasting is not allowed on it.
export function fastingReason(
  day: CivilDate,
  timeZone: string,
): string | null {
  const noon = zonedTimeToUtc(day.year, day.month, day.day, 12, 0, timeZone)
  const hijri = getHijriDate(noon, timeZone)
  const month = hijri.month
  const hDay = hijri.day

  // Days on which fasting is forbidden:
  // Eid al-Fitr (1 Shawwal) and Eid al-Adha + the days of Tashreeq (10-13 Dhul-Hijjah).
  if (month === 10 && hDay === 1) return null
  if (month === 12 && hDay >= 10 && hDay <= 13) return null

  const weekday = civilWeekday(day)
  const specific: string[] = []

  if (month === 9) specific.push('من أيام رمضان')
  if (month === 10 && hDay >= 2) specific.push('من صيام الست من شوال')
  if (month === 12 && hDay === 9) specific.push('يوم عرفة')
  if (month === 12 && hDay >= 1 && hDay <= 8) {
    specific.push('من العشر من ذي الحجة')
  }
  if (month === 1 && hDay === 9) specific.push('يوم تاسوعاء')
  if (month === 1 && hDay === 10) specific.push('يوم عاشوراء')
  if (month !== 9 && hDay >= 13 && hDay <= 15) {
    specific.push(`من الأيام البيض (${hDay} ${hijri.monthName})`)
  }
  if (weekday === 1) specific.push('يوم الاثنين')
  if (weekday === 4) specific.push('يوم الخميس')

  if (specific.length > 0) return specific.join('، ')

  // Other days of the sacred months (Rajab, Muharram, Dhul-Qi'dah, Dhul-Hijjah).
  const sacred = SACRED_MONTHS[month]
  if (sacred) return `من صيام شهر ${sacred} (شهر حرام)`

  return null
}

// Time of the Duha prayer reminder (after sunrise).
export function duhaTime(times: PrayerDates): Date {
  return new Date(
    times.sunrise.getTime() + DUHA_AFTER_SUNRISE_MINUTES * MINUTE_MS,
  )
}

type PrayerLocation = Pick<
  ScheduleSettings,
  'latitude' | 'longitude' | 'method' | 'timezone'
>

// Start of the last third of the night that is running at `now`.
// `endDate` is the civil date on whose Fajr this night ends.
export function qiyamStart(
  now: Date,
  settings: PrayerLocation,
): { at: Date; endDate: CivilDate } {
  const tz = settings.timezone
  const today = localCivilDate(now, tz)
  const compute = (day: CivilDate) =>
    computePrayerTimes(
      settings.latitude,
      settings.longitude,
      settings.method,
      day,
    )

  let nightStart: Date
  let nightEnd: Date
  let endDate: CivilDate

  if (now.getTime() < compute(today).fajr.getTime()) {
    // After midnight, before today's Fajr: the night started yesterday.
    nightStart = compute(addDaysCivil(today, -1)).maghrib
    nightEnd = compute(today).fajr
    endDate = today
  } else {
    nightStart = compute(today).maghrib
    nightEnd = compute(addDaysCivil(today, 1)).fajr
    endDate = addDaysCivil(today, 1)
  }

  const at = new Date(
    nightStart.getTime() +
      (2 / 3) * (nightEnd.getTime() - nightStart.getTime()),
  )
  return { at, endDate }
}

// When to remind about fasting on the given fasting day.
function fastingReminderTime(
  fastDay: CivilDate,
  settings: ScheduleSettings,
): Date {
  const tz = settings.timezone
  if (settings.fastingReminder === 'before_fajr') {
    const fajr = computePrayerTimes(
      settings.latitude,
      settings.longitude,
      settings.method,
      fastDay,
    ).fajr
    return new Date(fajr.getTime() - FASTING_BEFORE_FAJR_MINUTES * MINUTE_MS)
  }
  const prevDay = addDaysCivil(fastDay, -1)
  const hour = settings.fastingReminder === 'late' ? 22 : 20
  return zonedTimeToUtc(prevDay.year, prevDay.month, prevDay.day, hour, 0, tz)
}

// The alarm text for one occurrence of a personal reminder.
function reminderBody(reminder: Reminder): string {
  const at = formatHHMM(reminder.time)
  if (reminder.leadMinutes > 0) {
    return `تذكير قبل ${minutesText(reminder.leadMinutes)} — الموعد ${at}.`
  }
  return `حان الموعد — ${at}.`
}

// All reminders that are due around `now` (within the scheduler window).
export function getDueEvents(
  settings: ScheduleSettings,
  now: Date,
): PushEvent[] {
  const events: PushEvent[] = []
  const tz = settings.timezone
  const today = localCivilDate(now, tz)
  const todayIso = isoDate(today)
  const tomorrow = addDaysCivil(today, 1)
  const times = computePrayerTimes(
    settings.latitude,
    settings.longitude,
    settings.method,
    today,
  )

  // 1) The five daily prayers: adhan reminders.
  for (const key of PRAYERS) {
    const prayerTime = times[key]
    const label = PRAYER_LABELS[key]
    const prayerClock = clockText(prayerTime, tz)
    const remainingMs = prayerTime.getTime() - now.getTime()

    if (settings.notifyAdhan && settings.adhanBeforeMinutes > 0) {
      const before = new Date(
        prayerTime.getTime() - settings.adhanBeforeMinutes * MINUTE_MS,
      )
      // Do not send a "before" reminder once the prayer time has begun.
      if (isDue(before, now) && remainingMs > MINUTE_MS) {
        const mins = Math.round(remainingMs / MINUTE_MS)
        events.push({
          key: `adhan:${todayIso}:${key}`,
          at: before.getTime(),
          kind: 'adhan',
          sound: true,
          title: `🕌 صلاة ${label} بعد ${minutesText(mins)}`,
          body: `موعد أذان ${label} ${prayerClock}. جهّز نفسك للصلاة.`,
          url: '/',
          tag: `adhan-${key}`,
        })
      }
    }

    if (settings.notifyPrayerTime && isDue(prayerTime, now)) {
      events.push({
        key: `prayer:${todayIso}:${key}`,
        at: prayerTime.getTime(),
        kind: 'prayer',
        sound: true,
        title: `🕌 حان وقت صلاة ${label}`,
        body: `الآن ${prayerClock}. حي على الصلاة، حي على الفلاح.`,
        url: '/',
        tag: `prayer-${key}`,
      })
    }
  }

  // 2) Morning and evening azkar (different from prayer reminders).
  if (settings.notifyDhikr) {
    const morningAt = new Date(times.fajr.getTime() + 15 * MINUTE_MS)
    if (isDue(morningAt, now, DHIKR_BEHIND_MS)) {
      events.push({
        key: `dhikr:${todayIso}:morning`,
        at: morningAt.getTime(),
        kind: 'dhikr',
        sound: true,
        title: '📿 حان وقت أذكار الصباح',
        body: 'ابدأ بـ «سبحان الله وبحمده، سبحان الله العظيم» ١٠٠ مرة، واقرأ أذكار الصباح كاملة.',
        url: '/azkar#morning',
        tag: 'dhikr-morning',
      })
    }
    const eveningAt = new Date(times.asr.getTime() + 15 * MINUTE_MS)
    if (isDue(eveningAt, now, DHIKR_BEHIND_MS)) {
      events.push({
        key: `dhikr:${todayIso}:evening`,
        at: eveningAt.getTime(),
        kind: 'dhikr',
        sound: true,
        title: '📿 حان وقت أذكار المساء',
        body: 'ابدأ بـ «أعوذ بكلمات الله التامات من شر ما خلق» ٣ مرات، واقرأ أذكار المساء كاملة.',
        url: '/azkar#evening',
        tag: 'dhikr-evening',
      })
    }
  }

  // 3) Duha prayer (a separate reminder, not an adhan).
  if (settings.notifyDuha) {
    const duhaAt = duhaTime(times)
    if (isDue(duhaAt, now, EXTRA_BEHIND_MS)) {
      events.push({
        key: `duha:${todayIso}`,
        at: duhaAt.getTime(),
        kind: 'duha',
        sound: true,
        title: '☀️ حان وقت صلاة الضحى',
        body: `الآن ${clockText(duhaAt, tz)}. صلاة الضحى، أقلها ركعتان.`,
        url: '/',
        tag: 'duha',
      })
    }
  }

  // 4) Night prayer: start of the last third of the night (a separate reminder).
  if (settings.notifyQiyam) {
    const qiyam = qiyamStart(now, settings)
    if (isDue(qiyam.at, now, EXTRA_BEHIND_MS)) {
      events.push({
        key: `qiyam:${isoDate(qiyam.endDate)}`,
        at: qiyam.at.getTime(),
        kind: 'qiyam',
        sound: true,
        title: '🌙 قيام الليل',
        body: `الآن ${clockText(qiyam.at, tz)}. دخل الثلث الأخير من الليل. قم فصلِّ وادعُ الله.`,
        url: '/',
        tag: 'qiyam',
      })
    }
  }

  // 4b) Daily Quran wird reminder (ورد اليوم). Devices saved before this
  // feature existed have no value, so it defaults to on at 8:00 PM.
  if (settings.notifyWird !== false) {
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(settings.wirdTime || '20:00')
    if (match) {
      const at = zonedTimeToUtc(
        today.year,
        today.month,
        today.day,
        Number(match[1]),
        Number(match[2]),
        tz,
      )
      if (isDue(at, now, EXTRA_BEHIND_MS)) {
        events.push({
          key: `wird:${todayIso}`,
          at: at.getTime(),
          kind: 'wird',
          sound: true,
          title: '📖 حان وقت ورد اليوم',
          body: 'افتح المصحف واقرأ وردك. لسه عندك ورد النهارده.',
          url: '/quran',
          tag: 'wird',
        })
      }
    }
  }

  // 5) Fasting reminder for today or tomorrow (when one of them is a fasting day).
  if (settings.notifyFasting) {
    for (const fastDay of [today, tomorrow]) {
      const reason = fastingReason(fastDay, tz)
      if (!reason) continue
      const remindAt = fastingReminderTime(fastDay, settings)
      if (!isDue(remindAt, now, FASTING_BEHIND_MS)) continue
      const isToday = isoDate(fastDay) === todayIso
      events.push({
        key: `fast:${isoDate(fastDay)}`,
        at: remindAt.getTime(),
        kind: 'fast',
        sound: true,
        title: isToday ? '🌙 تذكير بصيام اليوم' : '🌙 تذكير بصيام الغد',
        body: isToday
          ? `النهارده صيام: ${reason}. اتسحر وانوي الصيام.`
          : `غدًا صيام: ${reason}. متنساش تنوي الصيام وتصحى للسحور.`,
        url: '/#fasting',
        tag: 'fasting',
      })
    }
  }

  // 6) Personal alarms added inside the app (the "المنبه" section).
  const reminders = Array.isArray(settings.reminders) ? settings.reminders : []
  for (const reminder of reminders) {
    if (!reminder.enabled) continue
    const timeMatch = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(reminder.time)
    if (!timeMatch) continue
    const hour = Number(timeMatch[1])
    const minute = Number(timeMatch[2])

    for (const day of [today, tomorrow]) {
      const dayIso = isoDate(day)
      if (reminder.repeat === 'once') {
        if (reminder.date !== dayIso) continue
      } else if (reminder.repeat === 'weekly') {
        const weekday = civilWeekday(day)
        if (!reminder.days.includes(weekday)) continue
      }

      const occurrence = zonedTimeToUtc(
        day.year,
        day.month,
        day.day,
        hour,
        minute,
        tz,
      )
      const at = new Date(
        occurrence.getTime() - reminder.leadMinutes * MINUTE_MS,
      )
      if (!isDue(at, now)) continue

      events.push({
        key: `alarm:${reminder.id}:${dayIso}:${reminder.time}`,
        at: at.getTime(),
        kind: 'alarm',
        sound: reminder.sound,
        title: `⏰ ${reminder.title}`,
        body: reminderBody(reminder),
        url: '/#alarms',
        tag: `alarm-${reminder.id}`,
      })
    }
  }

  return events
}
