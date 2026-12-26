import { NextResponse } from 'next/server'
import { hasVapidKeys, sendPush } from '@/lib/push'
import { sanitizeSettings } from '@/lib/settings'
import { loadDevices, saveDevices } from '@/lib/store'

type TestBody = {
  endpoint?: unknown
  subscription?: {
    endpoint?: unknown
    keys?: { p256dh?: unknown; auth?: unknown }
  }
  settings?: unknown
}

// Sends one test notification to this device.
// If the device is not saved on the server yet, it saves it first.
export async function POST(req: Request) {
  let body: TestBody
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 })
  }
  const sub = body?.subscription
  const endpoint =
    typeof body?.endpoint === 'string'
      ? body.endpoint
      : typeof sub?.endpoint === 'string'
        ? sub.endpoint
        : null
  if (!endpoint) {
    return NextResponse.json({ error: 'missing endpoint' }, { status: 400 })
  }
  if (!hasVapidKeys()) {
    return NextResponse.json(
      { ok: false, error: 'vapid keys missing' },
      { status: 500 },
    )
  }

  try {
    const devices = await loadDevices()
    let device = devices.find((d) => d.endpoint === endpoint)

    // Not saved yet: save it now if the request has the full subscription.
    if (!device) {
      const p256dh = sub?.keys?.p256dh
      const authKey = sub?.keys?.auth
      const settings = sanitizeSettings(body.settings)
      if (
        typeof sub?.endpoint !== 'string' ||
        sub.endpoint !== endpoint ||
        typeof p256dh !== 'string' ||
        typeof authKey !== 'string' ||
        !settings
      ) {
        return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
      }
      device = {
        endpoint,
        p256dh,
        auth: authKey,
        settings,
        sentKeys: [],
        updatedAt: new Date().toISOString(),
      }
      devices.push(device)
      await saveDevices(devices)
    }

    const result = await sendPush(
      {
        endpoint: device.endpoint,
        p256dh: device.p256dh,
        auth: device.auth,
      },
      {
        title: '🕌 إشعار تجربة',
        body: 'الإشعارات شغالة. كده بالظبط هتوصلك تنبيهات الصلاة والأذكار والصيام والمنبه.',
        url: '/',
        tag: 'test',
      },
    )
    return NextResponse.json({ ok: result === 'ok', result })
  } catch (err) {
    const msg = (err as Error).message || ''
    console.error('Test push failed:', msg)
    if (/blob|storage|BLOB_READ_WRITE/i.test(msg)) {
      return NextResponse.json(
        { ok: false, error: 'storage error' },
        { status: 500 },
      )
    }
    return NextResponse.json({ ok: false, error: 'server error' }, { status: 500 })
  }
}
