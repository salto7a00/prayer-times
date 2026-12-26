import { NextResponse, type NextRequest } from 'next/server'
import { addDaysCivil, getHijriDate, localCivilDate } from '@/lib/hijri'
import {
  computePrayerTimes,
  isMethodKey,
  PRAYER_LABELS,
  PRAYERS,
  type MethodKey,
} from '@/lib/prayer'
import { clockText, duhaTime, fastingReason, qiyamStart } from '@/lib/schedule'
import { isValidTimeZone } from '@/lib/settings'

export const dynamic = 'force-dynamic'

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Cache-Control': 'no-store',
}

// Prayer times for home screen widgets (iPhone Scriptable).
// Example: /api/widget?lat=30.0444&lng=31.2357&tz=Africa/Cairo&method=egyptian&city=القاهرة
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams

  const latitude = Number(sp.get('lat'))
  const longitude = Number(sp.get('lng'))
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90) {
    return NextResponse.json(
      { error: 'invalid lat' },
      { status: 400, headers: CORS_HEADERS },
    )
  }
  if (!Number.isFinite(longitude) || longitude < -180 || longitude > 180) {
    return NextResponse.json(
      { error: 'invalid lng' },
      { status: 400, headers: CORS_HEADERS },
    )
  }

  const rawTz = sp.get('tz') ?? ''
  const timezone = isValidTimeZone(rawTz) ? rawTz : 'Africa/Cairo'
  const rawMethod = sp.get('method') ?? ''
  const method: MethodKey = isMethodKey(rawMethod) ? rawMethod : 'egyptian'
  const city = (sp.get('city') ?? '').slice(0, 80).trim()

  const now = new Date()
  const today = localCivilDate(now, timezone)
  const tomorrow = addDaysCivil(today, 1)

  const todayTimes = computePrayerTimes(latitude, longitude, method, today)
  const tomorrowFajr = computePrayerTimes(
    latitude,
    longitude,
    method,
    tomorrow,
  ).fajr

  let next: {
    key: string
    label: string
    time: string
    at: string
    tomorrow: boolean
  } | null = null
  for (const key of PRAYERS) {
    if (todayTimes[key].getTime() > now.getTime()) {
      next = {
        key,
        label: PRAYER_LABELS[key],
        time: clockText(todayTimes[key], timezone),
        at: todayTimes[key].toISOString(),
        tomorrow: false,
      }
      break
    }
  }
  if (!next) {
    next = {
      key: 'fajr',
      label: PRAYER_LABELS.fajr,
      time: clockText(tomorrowFajr, timezone),
      at: tomorrowFajr.toISOString(),
      tomorrow: true,
    }
  }

  const hijri = getHijriDate(now, timezone)
  const weekday = new Intl.DateTimeFormat('ar-EG', {
    timeZone: timezone,
    weekday: 'long',
  }).format(now)
  const gregorian = new Intl.DateTimeFormat('ar-EG-u-nu-latn', {
    timeZone: timezone,
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(now)

  const duha = duhaTime(todayTimes)
  const qiyam = qiyamStart(now, { latitude, longitude, method, timezone })

  return NextResponse.json(
    {
      city: city || 'موقعك',
      hijri: `${weekday} ${hijri.day} ${hijri.monthName} ${hijri.year} هـ`,
      gregorian,
      timezone,
      next,
      prayers: PRAYERS.map((key) => ({
        key,
        label: PRAYER_LABELS[key],
        time: clockText(todayTimes[key], timezone),
      })),
      extra: [
        { label: 'الشروق', time: clockText(todayTimes.sunrise, timezone) },
        { label: 'الضحى', time: clockText(duha, timezone) },
        { label: 'قيام الليل', time: clockText(qiyam.at, timezone) },
      ],
      fasting: {
        today: fastingReason(today, timezone),
        tomorrow: fastingReason(tomorrow, timezone),
      },
      updatedAt: now.toISOString(),
    },
    { headers: CORS_HEADERS },
  )
}

export async function OPTIONS() {
  return new NextResponse(null, { status: 204, headers: CORS_HEADERS })
}
