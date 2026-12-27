// Helpers for the Quran (Mushaf) page: loading the text, the ayah audio URLs
// (recitation of Sheikh Abdul Basit Abdul Samad) and offline caches.

export type QuranVerse = { id: number; text: string }

export type QuranSurah = {
  id: number
  name: string
  transliteration: string
  type: string
  total_verses: number
  verses: QuranVerse[]
}

// One ayah with its place in the whole Quran (index 0 .. 6235).
export type FlatAyah = {
  index: number
  surah: number
  ayah: number
  text: string
}

export const QURAN_DATA_URL = '/quran/quran.json'
export const QURAN_TEXT_CACHE = 'quran-text-v1'
export const QURAN_AUDIO_CACHE = 'quran-audio-v1'
export const RECITER_NAME = 'الشيخ عبد الباسط عبد الصمد'
export const RECITER_AUDIO_BASE =
  'https://everyayah.com/data/Abdul_Basit_Murattal_192kbps'

function pad3(n: number): string {
  return String(n).padStart(3, '0')
}

// Audio file of one ayah, for example 001001.mp3 for Al-Fatiha ayah 1.
export function ayahAudioUrl(surah: number, ayah: number): string {
  return `${RECITER_AUDIO_BASE}/${pad3(surah)}${pad3(ayah)}.mp3`
}

// Surah 1 includes the Basmala as its first ayah, and surah 9 has none.
export function surahHasBasmala(surah: number): boolean {
  return surah !== 1 && surah !== 9
}

// Loads the whole Quran text. The on-device cache is tried first so reading
// and the daily wird keep working without internet after the first visit.
export async function loadQuran(): Promise<QuranSurah[]> {
  let cache: Cache | null = null
  try {
    if (typeof caches !== 'undefined') {
      cache = await caches.open(QURAN_TEXT_CACHE)
    }
  } catch {
    cache = null
  }

  if (cache) {
    try {
      const hit = await cache.match(QURAN_DATA_URL)
      if (hit) return (await hit.json()) as QuranSurah[]
    } catch {
      // broken cache entry: load it again from the network below
    }
  }

  const res = await fetch(QURAN_DATA_URL)
  if (!res.ok) throw new Error('failed to load quran text')
  if (cache) {
    try {
      await cache.put(QURAN_DATA_URL, res.clone())
    } catch {
      // out of space: keep reading from the network copy
    }
  }
  return (await res.json()) as QuranSurah[]
}

// Flattens all ayat into one list, plus the first index of every surah.
export function flattenQuran(surahs: QuranSurah[]): {
  flat: FlatAyah[]
  starts: number[]
} {
  const flat: FlatAyah[] = []
  const starts: number[] = []
  for (const surah of surahs) {
    starts[surah.id] = flat.length
    for (const verse of surah.verses) {
      flat.push({
        index: flat.length,
        surah: surah.id,
        ayah: verse.id,
        text: verse.text,
      })
    }
  }
  return { flat, starts }
}

// Global index of an ayah, or -1 if the place is not valid.
export function ayahIndex(
  starts: number[],
  place: { surah: number; ayah: number },
): number {
  const base = starts[place.surah]
  if (base === undefined) return -1
  const index = base + place.ayah - 1
  const next = starts[place.surah + 1]
  if (index < base) return -1
  if (next !== undefined && index >= next) return -1
  return index
}
