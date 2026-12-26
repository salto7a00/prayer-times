'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { onSoundEnded, playSound, stopSound } from '@/lib/sound'

export type ActiveAlarm = {
  key: string
  title: string
  body: string
  clock: string
  url: string
  soundUrl: string | null
  loop: boolean
}

type SoundState = 'stopped' | 'playing' | 'blocked'

// Full-screen alarm shown inside the app when a reminder or prayer is due.
// The sound button stops/starts the sound only; the alarm stays on screen.
export default function AlarmOverlay({
  alarm,
  onClose,
}: {
  alarm: ActiveAlarm
  onClose: () => void
}) {
  const [soundState, setSoundState] = useState<SoundState>('stopped')
  // The parent re-renders every second (clock), so keep onClose in a ref.
  // Otherwise the sound effect would restart on every tick.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const closedRef = useRef(false)
  const runIdRef = useRef(0)
  const loopTimerRef = useRef<number | null>(null)
  const offEndedRef = useRef<(() => void) | null>(null)

  const clearLoopTimer = useCallback(() => {
    if (loopTimerRef.current !== null) {
      window.clearTimeout(loopTimerRef.current)
      loopTimerRef.current = null
    }
  }, [])

  const clearEndedListener = useCallback(() => {
    if (offEndedRef.current) {
      offEndedRef.current()
      offEndedRef.current = null
    }
  }, [])

  const close = useCallback(() => {
    if (closedRef.current) return
    closedRef.current = true
    runIdRef.current += 1
    clearLoopTimer()
    clearEndedListener()
    stopSound()
    onCloseRef.current()
  }, [clearLoopTimer, clearEndedListener])

  const stopAudio = useCallback(() => {
    runIdRef.current += 1
    clearLoopTimer()
    clearEndedListener()
    stopSound()
    setSoundState('stopped')
  }, [clearLoopTimer, clearEndedListener])

  const startAudio = useCallback(
    (url: string, loop: boolean) => {
      runIdRef.current += 1
      const runId = runIdRef.current
      clearLoopTimer()
      clearEndedListener()
      offEndedRef.current = onSoundEnded(() => {
        // The adhan plays once; when it ends, the alarm closes itself.
        if (runIdRef.current === runId && !loop) close()
      })
      setSoundState('stopped')
      void playSound(url, { loop }).then((ok) => {
        if (runIdRef.current !== runId) return
        if (ok) {
          setSoundState('playing')
          if (loop) {
            // The chime repeats for 30 seconds, then the alarm closes itself.
            loopTimerRef.current = window.setTimeout(() => close(), 30000)
          }
        } else {
          setSoundState('blocked')
        }
      })
    },
    [clearLoopTimer, clearEndedListener, close],
  )

  useEffect(() => {
    closedRef.current = false
    setSoundState('stopped')
    if (!alarm.soundUrl) return
    startAudio(alarm.soundUrl, alarm.loop)
    return () => {
      runIdRef.current += 1
      if (loopTimerRef.current !== null) {
        window.clearTimeout(loopTimerRef.current)
        loopTimerRef.current = null
      }
      if (offEndedRef.current) {
        offEndedRef.current()
        offEndedRef.current = null
      }
      stopSound()
    }
  }, [alarm, startAudio])

  const soundUrl = alarm.soundUrl
  const soundLabel =
    soundState === 'playing'
      ? '🔇 إيقاف الصوت'
      : soundState === 'blocked'
        ? '🔊 اضغط لتشغيل الصوت'
        : '🔊 تشغيل الصوت'

  return (
    <div className="alarm-overlay" role="alertdialog" aria-modal="true">
      <div className="alarm-box">
        <div className="ornament">۞</div>
        <div className="alarm-clock">{alarm.clock}</div>
        <h2 className="alarm-title">{alarm.title}</h2>
        <p className="alarm-body">{alarm.body}</p>

        {soundUrl && (
          <button
            type="button"
            className="btn primary alarm-sound-btn"
            onClick={() => {
              if (soundState === 'playing') stopAudio()
              else startAudio(soundUrl, alarm.loop)
            }}
          >
            {soundLabel}
          </button>
        )}

        <div className="alarm-actions">
          <button type="button" className="btn" onClick={close}>
            إيقاف التنبيه
          </button>
          {alarm.url && alarm.url !== '/' && (
            <a className="btn" href={alarm.url} onClick={close}>
              افتح
            </a>
          )}
        </div>

        {soundState === 'playing' && (
          <p className="muted small">
            الصوت شغال... اضغط «إيقاف الصوت» عشان تسكّته من غير ما تقفل التنبيه.
          </p>
        )}
        {soundState === 'stopped' && soundUrl && (
          <p className="muted small">الصوت متوقف، والتنبيه لسه مفتوح.</p>
        )}
      </div>
    </div>
  )
}
