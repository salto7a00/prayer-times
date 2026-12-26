import {
  CalculationMethod,
  Coordinates,
  Madhab,
  PrayerTimes,
  type CalculationParameters,
} from 'adhan'
import type { CivilDate } from './hijri'

export const PRAYERS = ['fajr', 'dhuhr', 'asr', 'maghrib', 'isha'] as const
export type PrayerKey = (typeof PRAYERS)[number]

export const PRAYER_LABELS: Record<PrayerKey, string> = {
  fajr: 'الفجر',
  dhuhr: 'الظهر',
  asr: 'العصر',
  maghrib: 'المغرب',
  isha: 'العشاء',
}

export const METHODS = {
  egyptian: 'مصر (الهيئة المصرية العامة للمساحة)',
  umm_alqura: 'أم القرى (السعودية)',
  mwl: 'رابطة العالم الإسلامي',
  karachi: 'كراتشي (باكستان والهند)',
  dubai: 'دبي',
  turkey: 'تركيا',
  north_america: 'أمريكا الشمالية (ISNA)',
  moonsighting: 'لجنة رؤية الهلال',
} as const

export type MethodKey = keyof typeof METHODS

const METHOD_BUILDERS: Record<MethodKey, () => CalculationParameters> = {
  egyptian: CalculationMethod.Egyptian,
  umm_alqura: CalculationMethod.UmmAlQura,
  mwl: CalculationMethod.MuslimWorldLeague,
  karachi: CalculationMethod.Karachi,
  dubai: CalculationMethod.Dubai,
  turkey: CalculationMethod.Turkey,
  north_america: CalculationMethod.NorthAmerica,
  moonsighting: CalculationMethod.MoonsightingCommittee,
}

export type PrayerDates = Record<PrayerKey, Date> & { sunrise: Date }

export function isMethodKey(value: string): value is MethodKey {
  return value in METHODS
}

// Prayer time instants (UTC) for one civil day at the user's location.
export function computePrayerTimes(
  latitude: number,
  longitude: number,
  method: MethodKey,
  civil: CivilDate,
): PrayerDates {
  const params = (METHOD_BUILDERS[method] ?? CalculationMethod.Egyptian)()
  params.madhab = Madhab.Shafi
  const coordinates = new Coordinates(latitude, longitude)
  // A local noon date keeps the civil day components the same on every machine.
  const date = new Date(civil.year, civil.month - 1, civil.day, 12)
  const pt = new PrayerTimes(coordinates, date, params)
  return {
    fajr: pt.fajr,
    sunrise: pt.sunrise,
    dhuhr: pt.dhuhr,
    asr: pt.asr,
    maghrib: pt.maghrib,
    isha: pt.isha,
  }
}
