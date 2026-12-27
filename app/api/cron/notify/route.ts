import { createHash, timingSafeEqual } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { sendPush } from '@/lib/push'
import { getDueEvents } from '@/lib/schedule'
import { loadDevices, saveDevices } from '@/lib/store'

export const dynamic = 'force-dynamic'

const MAX_SENT_KEYS_PER_DEVICE = 120

function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest(),
  )
}

// A token derived from the VAPID private key. It lets the scheduler call this
// route when CRON_SECRET is not set on the server, without exposing the key.
function derivedToken(): string | null {
  const priv = process.env.VAPID_PRIVATE_KEY
  if (!priv) return null
  return createHash('sha256').update(`cron:${priv}`).digest('hex')
}

function isAuthorized(req: NextRequest): boolean {
  const header = req.headers.get('authorization')
  const supplied = header?.startsWith('Bearer ')
    ? header.slice(7)
    : req.nextUrl.searchParams.get('key')
  if (!supplied) return false
  const accepted = [process.env.CRON_SECRET, derivedToken()].filter(
    (v): v is string => Boolean(v),
  )
  return accepted.some((secret) => safeEqual(supplied, secret))
}

// Called by the scheduler every few minutes (GitHub Actions or cron-job.org).
// For every device, sends the reminders that are due around now.
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const now = new Date()
  const isTest = req.nextUrl.searchParams.get('test') === '1'
  try {
    const devices = await loadDevices()
    let sent = 0
    let removed = 0
    let changed = false
    const keep: typeof devices = []

    for (const device of devices) {
      if (!Array.isArray(device.sentKeys)) device.sentKeys = []
      const events = getDueEvents(device.settings, now)
      let gone = false

      // test=1: send one test push to every saved device right now.
      if (isTest) {
        const result = await sendPush(
          {
            endpoint: device.endpoint,
            p256dh: device.p256dh,
            auth: device.auth,
          },
          {
            title: '🕌 إشعار تجربة',
            body: 'الإشعارات شغالة والتطبيق مقفول.',
            url: '/',
            tag: 'test',
            kind: 'test',
          },
        )
        if (result === 'ok') {
          sent++
          keep.push(device)
        } else if (result === 'gone') {
          removed++
          changed = true
        } else {
          keep.push(device)
        }
        continue
      }

      for (const event of events) {
        if (device.sentKeys.includes(event.key)) continue
        const result = await sendPush(
          {
            endpoint: device.endpoint,
            p256dh: device.p256dh,
            auth: device.auth,
          },
          {
            title: event.title,
            body: event.body,
            url: event.url,
            tag: event.tag,
            kind: event.kind,
          },
        )
        if (result === 'ok') {
          sent++
          device.sentKeys.push(event.key)
          changed = true
        } else if (result === 'gone') {
          gone = true
          break
        }
        // "error": keep the event unsent so the next run can retry.
      }

      if (gone) {
        removed++
        changed = true
        continue
      }
      if (device.sentKeys.length > MAX_SENT_KEYS_PER_DEVICE) {
        device.sentKeys = device.sentKeys.slice(-MAX_SENT_KEYS_PER_DEVICE)
        changed = true
      }
      keep.push(device)
    }

    if (changed) await saveDevices(keep)
    return NextResponse.json({
      ok: true,
      devices: keep.length,
      sent,
      removed,
    })
  } catch (err) {
    console.error('Cron notify failed:', (err as Error).message)
    return NextResponse.json({ error: 'server error' }, { status: 500 })
  }
}
