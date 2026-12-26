export type CivilDate = { year: number; month: number; day: number }

// Hijri month names, index 0 = Muharram.
const HIJRI_MONTHS = [
  'محرم',
  'صفر',
  'ربيع الأول',
  'ربيع الآخر',
  'جمادى الأولى',
  'جمادى الآخرة',
  'رجب',
  'شعبان',
  'رمضان',
  'شوال',
  'ذو القعدة',
  'ذو الحجة',
]

// The civil (Gregorian) date of an instant in a given time zone.
export function localCivilDate(date: Date, timeZone: string): CivilDate {
  const parts = new Intl.DateTimeFormat('en-CA-u-nu-latn', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date)
  const get = (type: string) =>
    parseInt(parts.find((p) => p.type === type)?.value ?? '0', 10)
  return { year: get('year'), month: get('month'), day: get('day') }
}

export function addDaysCivil(c: CivilDate, days: number): CivilDate {
  const d = new Date(Date.UTC(c.year, c.month - 1, c.day + days))
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
  }
}

// 0 = Sunday, 1 = Monday, ... 6 = Saturday.
export function civilWeekday(c: CivilDate): number {
  return new Date(Date.UTC(c.year, c.month - 1, c.day)).getUTCDay()
}

function tzOffsetMs(instantMs: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  })
  const parts = dtf.formatToParts(new Date(instantMs))
  const get = (type: string) =>
    parseInt(parts.find((p) => p.type === type)?.value ?? '0', 10)
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  )
  return asUtc - Math.floor(instantMs / 1000) * 1000
}

// Converts a wall-clock time in a time zone to the matching UTC instant.
export function zonedTimeToUtc(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone: string,
): Date {
  const guess = Date.UTC(year, month - 1, day, hour, minute)
  const offset1 = tzOffsetMs(guess, timeZone)
  let ts = guess - offset1
  const offset2 = tzOffsetMs(ts, timeZone)
  if (offset2 !== offset1) ts = guess - offset2
  return new Date(ts)
}

export type HijriDate = {
  day: number
  month: number
  year: number
  monthName: string
}

// Hijri (Umm al-Qura) date of an instant, as seen in a time zone.
export function getHijriDate(date: Date, timeZone: string): HijriDate {
  const parts = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', {
    timeZone,
    day: 'numeric',
    month: 'numeric',
    year: 'numeric',
  }).formatToParts(date)
  const get = (type: string) =>
    parseInt(parts.find((p) => p.type === type)?.value ?? '0', 10)
  const day = get('day')
  const month = get('month')
  const year = get('year')
  return { day, month, year, monthName: HIJRI_MONTHS[month - 1] ?? '' }
}
