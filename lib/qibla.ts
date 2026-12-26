// Qibla direction (great-circle bearing to the Kaaba) and helpers.
const KAABA_LAT = 21.4225
const KAABA_LNG = 39.8262
const EARTH_RADIUS_KM = 6371

export function normalizeDegrees(deg: number): number {
  return ((deg % 360) + 360) % 360
}

// Bearing (0..360, clockwise from true north) from a location to the Kaaba.
export function qiblaBearing(latitude: number, longitude: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const phi1 = toRad(latitude)
  const phi2 = toRad(KAABA_LAT)
  const dLambda = toRad(KAABA_LNG - longitude)
  const y = Math.sin(dLambda)
  const x =
    Math.cos(phi1) * Math.tan(phi2) - Math.sin(phi1) * Math.cos(dLambda)
  return normalizeDegrees((Math.atan2(y, x) * 180) / Math.PI)
}

// Distance to the Kaaba in kilometers.
export function distanceToKaabaKm(
  latitude: number,
  longitude: number,
): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dPhi = toRad(KAABA_LAT - latitude)
  const dLambda = toRad(KAABA_LNG - longitude)
  const a =
    Math.sin(dPhi / 2) ** 2 +
    Math.cos(toRad(latitude)) *
      Math.cos(toRad(KAABA_LAT)) *
      Math.sin(dLambda / 2) ** 2
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(a)))
}

// Signed shortest turn from angle `from` to angle `to`, in (-180, 180].
export function angleDelta(from: number, to: number): number {
  return ((to - from + 540) % 360) - 180
}

const DIRECTIONS = [
  'الشمال',
  'الشمال الشرقي',
  'الشرق',
  'الجنوب الشرقي',
  'الجنوب',
  'الجنوب الغربي',
  'الغرب',
  'الشمال الغربي',
]

// Name of the direction of a bearing, for example 136° = "الجنوب الشرقي".
export function compassDirection(deg: number): string {
  return DIRECTIONS[Math.round(normalizeDegrees(deg) / 45) % 8]
}
