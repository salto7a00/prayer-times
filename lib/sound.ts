// Sound helper for the app (browser only).
// One shared audio element plays both the adhan and the reminder chime.
// On iPhone, audio needs one tap inside the page first (unlockAudio).

let audio: HTMLAudioElement | null = null
let chimeUrl: string | null = null
let silentUrl: string | null = null
let previewTimer: number | null = null

function wavDataUri(samples: Float32Array, sampleRate: number): string {
  const bytes = new Uint8Array(44 + samples.length * 2)
  const view = new DataView(bytes.buffer)
  const writeStr = (offset: number, text: string) => {
    for (let i = 0; i < text.length; i++) bytes[offset + i] = text.charCodeAt(i)
  }
  writeStr(0, 'RIFF')
  view.setUint32(4, 36 + samples.length * 2, true)
  writeStr(8, 'WAVE')
  writeStr(12, 'fmt ')
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true)
  view.setUint16(32, 2, true)
  view.setUint16(34, 16, true)
  writeStr(36, 'data')
  view.setUint32(40, samples.length * 2, true)
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]))
    view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true)
  }
  let binary = ''
  const chunk = 0x2000
  for (let i = 0; i < bytes.length; i += chunk) {
    const part = bytes.subarray(i, i + chunk)
    let s = ''
    for (let j = 0; j < part.length; j++) s += String.fromCharCode(part[j])
    binary += s
  }
  return `data:audio/wav;base64,${btoa(binary)}`
}

function getAudio(): HTMLAudioElement | null {
  if (typeof window === 'undefined') return null
  if (!audio) {
    audio = new Audio()
    audio.preload = 'auto'
    audio.setAttribute('playsinline', '')
  }
  return audio
}

// Must run inside a user tap/click so later alarms can play without a tap.
export function unlockAudio(): void {
  const a = getAudio()
  if (!a || a.dataset.unlocked === '1') return
  try {
    if (!silentUrl) silentUrl = wavDataUri(new Float32Array(600), 12000)
    a.muted = true
    a.src = silentUrl
    const result = a.play()
    if (result && typeof result.then === 'function') {
      result
        .then(() => {
          a.pause()
          a.currentTime = 0
          a.muted = false
          a.dataset.unlocked = '1'
        })
        .catch(() => {
          a.muted = false
        })
    } else {
      a.pause()
      a.muted = false
      a.dataset.unlocked = '1'
    }
  } catch {
    a.muted = false
  }
}

function clearPreviewTimer() {
  if (previewTimer !== null) {
    window.clearTimeout(previewTimer)
    previewTimer = null
  }
}

export type PlayOptions = {
  loop?: boolean
  // Stop automatically after this many seconds (used for the sound preview).
  previewSeconds?: number
}

export async function playSound(
  url: string,
  options: PlayOptions = {},
): Promise<boolean> {
  const a = getAudio()
  if (!a) return false
  clearPreviewTimer()
  try {
    a.pause()
    a.muted = false
    a.loop = Boolean(options.loop)
    a.src = url
    a.volume = 1
    await a.play()
    if (options.previewSeconds) {
      previewTimer = window.setTimeout(() => stopSound(), options.previewSeconds! * 1000)
    }
    return true
  } catch {
    return false
  }
}

export function stopSound(): void {
  clearPreviewTimer()
  const a = getAudio()
  if (!a) return
  try {
    a.pause()
    a.currentTime = 0
    a.loop = false
  } catch {
    // nothing to stop
  }
}

// A short soft chime (4 notes) used for reminders other than the adhan.
export function chimeSoundUrl(): string {
  if (chimeUrl) return chimeUrl
  const rate = 22050
  const notes = [523.25, 659.25, 783.99, 659.25]
  const noteDur = 0.55
  const gap = 0.45
  const total = notes.length * noteDur + gap
  const samples = new Float32Array(Math.floor(rate * total))
  notes.forEach((freq, idx) => {
    const start = Math.floor(idx * noteDur * rate)
    const len = Math.floor(noteDur * rate)
    for (let i = 0; i < len; i++) {
      const t = i / rate
      const env = Math.min(1, t / 0.015) * Math.exp(-3.2 * t)
      const value =
        0.32 * Math.sin(2 * Math.PI * freq * t) +
        0.1 * Math.sin(2 * Math.PI * freq * 2 * t)
      samples[start + i] += value * env
    }
  })
  chimeUrl = wavDataUri(samples, rate)
  return chimeUrl
}

// Calls `cb` when the current sound ends naturally (not when looped).
export function onSoundEnded(cb: () => void): () => void {
  const a = getAudio()
  if (!a) return () => {}
  a.addEventListener('ended', cb)
  return () => a.removeEventListener('ended', cb)
}
