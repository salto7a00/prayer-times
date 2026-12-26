import { NextResponse, type NextRequest } from 'next/server'
import { sendPush } from '@/lib/push'
import { getDueEvents } from '@/lib/schedule'
import { loadDevices, saveDevices } from '@/lib/store'

export const dynamic = 'force-dynamic'

const MAX_SENT_KEYS_PER_DEVICE = 120

function isAuthorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET
  if (!secret) return false
  const header = req.headers.get('authorization')
  const key = req.nextUrl.searchParams.get('key')
  return header === `Bearer ${secret}` || key === secret
}

// Called by the scheduler every few minutes (GitHub Actions or cron-job.org).
// For every device, sends the reminders that are due around now.
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 })
  }

  const now = new Date()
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
