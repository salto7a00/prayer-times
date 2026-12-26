'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  angleDelta,
  compassDirection,
  distanceToKaabaKm,
  normalizeDegrees,
  qiblaBearing,
} from '@/lib/qibla'

type CompassStatus = 'idle' | 'needsTap' | 'live' | 'denied' | 'unsupported'

type CompassEvent = DeviceOrientationEvent & { webkitCompassHeading?: number }
type DeviceOrientationStatic = typeof DeviceOrientationEvent & {
  requestPermission?: () => Promise<'granted' | 'denied'>
}

// Rotation of the screen from its natural orientation (0 in portrait).
function screenAngle(): number {
  try {
    const orientation = window.screen?.orientation
    if (orientation && typeof orientation.angle === 'number') {
      return orientation.angle
    }
  } catch {
    // fall through to the legacy property below
  }
  const legacy = (window as Window & { orientation?: number }).orientation
  return typeof legacy === 'number' ? legacy : 0
}

// Compass heading (0 = north, clockwise) from an orientation event, or null.
function readHeading(
  event: DeviceOrientationEvent,
  absoluteEvent: boolean,
): number | null {
  const webkit = (event as CompassEvent).webkitCompassHeading
  let raw: number | null = null
  if (typeof webkit === 'number' && Number.isFinite(webkit) && webkit >= 0) {
    raw = webkit
  } else if (
    typeof event.alpha === 'number' &&
    Number.isFinite(event.alpha) &&
    (absoluteEvent || event.absolute)
  ) {
    raw = 360 - event.alpha
  }
  if (raw === null) return null
  return normalizeDegrees(raw + screenAngle())
}

const TICKS = Array.from({ length: 72 }, (_, i) => {
  const angle = i * 5
  const major = i % 6 === 0
  const rad = (angle * Math.PI) / 180
  const r1 = major ? 92 : 98
  const r2 = 104
  return {
    x1: 120 + Math.sin(rad) * r1,
    y1: 120 - Math.cos(rad) * r1,
    x2: 120 + Math.sin(rad) * r2,
    y2: 120 - Math.cos(rad) * r2,
    major,
  }
})

// Qibla compass card. Collapsible like the other cards; the live compass only
// runs while the card is open. iPhone needs one tap to allow motion access.
export default function QiblaCard({
  latitude,
  longitude,
  open,
  onOpenChange,
}: {
  latitude: number
  longitude: number
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const qiblaDeg = useMemo(
    () => qiblaBearing(latitude, longitude),
    [latitude, longitude],
  )
  const distanceKm = useMemo(
    () => distanceToKaabaKm(latitude, longitude),
    [latitude, longitude],
  )
  const direction = compassDirection(qiblaDeg)
  const [status, setStatus] = useState<CompassStatus>('idle')
  const [heading, setHeading] = useState<number | null>(null)
  const cleanupRef = useRef<(() => void) | null>(null)
  const openRef = useRef(open)
  openRef.current = open

  const stop = useCallback(() => {
    cleanupRef.current?.()
    cleanupRef.current = null
  }, [])

  const start = useCallback(async () => {
    stop()
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setStatus('unsupported')
      return
    }
    const DOE = window.DeviceOrientationEvent as DeviceOrientationStatic
    if (typeof DOE.requestPermission === 'function') {
      // iPhone: the permission prompt needs a tap on the button.
      setStatus('idle')
      try {
        const result = await DOE.requestPermission()
        if (!openRef.current) return
        if (result !== 'granted') {
          setStatus('denied')
          return
        }
      } catch {
        if (openRef.current) setStatus('denied')
        return
      }
    }

    let smooth: number | null = null
    let gotHeading = false
    let lastUpdate = 0

    const handle = (event: Event, absoluteEvent: boolean) => {
      const raw = readHeading(event as DeviceOrientationEvent, absoluteEvent)
      if (raw === null) return
      gotHeading = true
      const t = performance.now()
      if (t - lastUpdate < 40) return
      lastUpdate = t
      smooth =
        smooth === null
          ? raw
          : normalizeDegrees(smooth + angleDelta(smooth, raw) * 0.3)
      setHeading(smooth)
      setStatus((prev) => (prev === 'live' ? prev : 'live'))
    }
    const onAbsolute = (event: Event) => handle(event, true)
    const onOrientation = (event: Event) => handle(event, false)

    window.addEventListener('deviceorientationabsolute', onAbsolute)
    window.addEventListener('deviceorientation', onOrientation)
    const timer = window.setTimeout(() => {
      if (!gotHeading) {
        setStatus((prev) => (prev === 'live' ? prev : 'unsupported'))
      }
    }, 3000)

    cleanupRef.current = () => {
      window.clearTimeout(timer)
      window.removeEventListener('deviceorientationabsolute', onAbsolute)
      window.removeEventListener('deviceorientation', onOrientation)
    }
    setStatus((prev) => (prev === 'live' ? prev : 'idle'))
  }, [stop])

  useEffect(() => {
    if (!open) {
      stop()
      setStatus('idle')
      setHeading(null)
      return
    }
    if (typeof window === 'undefined' || !('DeviceOrientationEvent' in window)) {
      setStatus('unsupported')
      return
    }
    const DOE = window.DeviceOrientationEvent as DeviceOrientationStatic
    if (typeof DOE.requestPermission === 'function') {
      setStatus('needsTap')
    } else {
      setStatus('idle')
      void start()
    }
    return () => {
      stop()
    }
  }, [open, start, stop])

  const headingDeg = heading ?? 0
  const needleAngle = qiblaDeg - headingDeg
  const aligned =
    status === 'live' &&
    heading !== null &&
    Math.abs(angleDelta(heading, qiblaDeg)) <= 5
  const distanceText = Math.round(distanceKm).toLocaleString('en-US')

  return (
    <section id="qibla" className="card qibla-card">
      <details
        className="accordion"
        open={open}
        onToggle={(e) => onOpenChange(e.currentTarget.open)}
      >
        <summary>
          <span className="acc-title">🧭 القبلة</span>
          <span className="acc-meta">
            {Math.round(qiblaDeg)}° من الشمال
          </span>
          <span className="acc-arrow" aria-hidden="true">
            ▾
          </span>
        </summary>
        <div className="acc-body">
          <div className="qibla-stage">
            <div className="qibla-dial" aria-hidden="true">
              <svg
                viewBox="0 0 240 240"
                className="qibla-dial-svg"
                style={{ transform: `rotate(${-headingDeg}deg)` }}
              >
                <circle
                  cx="120"
                  cy="120"
                  r="86"
                  fill="none"
                  stroke="rgba(228,194,124,0.16)"
                  strokeWidth="1"
                />
                {TICKS.map((tick, i) => (
                  <line
                    key={i}
                    x1={tick.x1}
                    y1={tick.y1}
                    x2={tick.x2}
                    y2={tick.y2}
                    stroke={
                      tick.major
                        ? 'rgba(228,194,124,0.85)'
                        : 'rgba(228,194,124,0.35)'
                    }
                    strokeWidth={tick.major ? 2 : 1}
                    strokeLinecap="round"
                  />
                ))}
                <text x="120" y="46" textAnchor="middle" dominantBaseline="central">
                  شمال
                </text>
                <text x="194" y="120" textAnchor="middle" dominantBaseline="central">
                  شرق
                </text>
                <text x="120" y="194" textAnchor="middle" dominantBaseline="central">
                  جنوب
                </text>
                <text x="46" y="120" textAnchor="middle" dominantBaseline="central">
                  غرب
                </text>
              </svg>
            </div>

            <div
              className="qibla-needle"
              style={{ transform: `rotate(${needleAngle}deg)` }}
              aria-hidden="true"
            >
              <span className="qibla-kaaba">🕋</span>
              <span className="qibla-arrow" />
            </div>

            <div className="qibla-hub" aria-hidden="true">
              <strong>{Math.round(qiblaDeg)}°</strong>
              <span>من الشمال</span>
            </div>

            <span className="qibla-aim" aria-hidden="true" />
          </div>

          <div className="qibla-status" aria-live="polite">
            {status === 'needsTap' && (
              <>
                <button
                  type="button"
                  className="btn primary qibla-start-btn"
                  onClick={() => void start()}
                >
                  🧭 شغّل البوصلة
                </button>
                <p className="muted small">
                  اضغط الزر واسمح بالوصول لحركة الجهاز عشان البوصلة تشتغل.
                </p>
              </>
            )}
            {status === 'idle' && (
              <p className="muted small">جاري تشغيل البوصلة...</p>
            )}
            {status === 'live' &&
              (aligned ? (
                <p className="qibla-aligned">✅ أنت متجه للقبلة</p>
              ) : (
                <p className="qibla-hint">
                  لف الموبايل ببطء لحد ما سهم الكعبة 🕋 يطلع لفوق ↑
                </p>
              ))}
            {status === 'denied' && (
              <>
                <button
                  type="button"
                  className="btn qibla-start-btn"
                  onClick={() => void start()}
                >
                  🔁 جرّب تاني
                </button>
                <p className="err small">
                  الإذن بالوصول للبوصلة مرفوض. على الآيفون: الإعدادات ← Safari ←
                  حركة الجهاز والاتجاهات ← اسمح، وبعدين اضغط «جرّب تاني». أو
                  استخدم الاتجاه من الشمال تحت.
                </p>
              </>
            )}
            {status === 'unsupported' && (
              <p className="muted small">
                البوصلة الحية مش متاحة على الجهاز ده (أو مش مسموح بها). استخدم
                الاتجاه من الشمال: اتجه ناحية {direction} ({Math.round(qiblaDeg)}
                °).
              </p>
            )}
          </div>

          <div className="qibla-facts">
            <span className="extra-chip">
              من الشمال: {Math.round(qiblaDeg)}° — {direction}
            </span>
            <span className="extra-chip">المسافة للكعبة: {distanceText} كم</span>
          </div>
          <p className="muted small qibla-tip">
            البوصلة بتشتغل على الموبايل (آيفون وأندرويد). لو الاتجاه مش مضبوط،
            حرّك الموبايل على شكل رقم 8.
          </p>
        </div>
      </details>
    </section>
  )
}
