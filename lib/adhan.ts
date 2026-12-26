import type { AdhanSoundKey } from './settings'

// Public recordings of the adhan. They are streamed when the app rings.
export const ADHAN_SOUND_URLS: Record<
  Exclude<AdhanSoundKey, 'none'>,
  string
> = {
  makkah: 'https://archive.org/download/AdhaN_M_up-by-muslem/019--1.mp3',
  madinah: 'https://archive.org/download/AdhaN_M_up-by-muslem/018-.mp3',
  abdulbasit: 'https://archive.org/download/AdhaN_M_up-by-muslem/049-.mp3',
  minshawi: 'https://archive.org/download/AdhaN_M_up-by-muslem/048-.mp3',
  alafasy: 'https://cdn.aladhan.com/audio/adhans/a9.mp3',
  husary: 'https://archive.org/download/AdhaN_M_up-by-muslem/044--.mp3',
}

export function adhanSoundUrl(key: AdhanSoundKey): string | null {
  if (key === 'none') return null
  return ADHAN_SOUND_URLS[key] ?? null
}
