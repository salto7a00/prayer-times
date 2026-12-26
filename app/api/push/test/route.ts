import { NextResponse } from 'next/server'
import { hasVapidKeys, sendPush } from '@/lib/push'
import { loadDevices } from '@/lib/store'

// Sends one test notification to this device.
export async function POST(req: Request) {
  let body: { endpoint?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 })
  }
  if (typeof body?.endpoint !== 'string') {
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
    const device = devices.find((d) => d.endpoint === body.endpoint)
    if (!device) {
      return NextResponse.json({ ok: false, error: 'not found' }, { status: 404 })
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
    console.error('Test push failed:', (err as Error).message)
    return NextResponse.json({ ok: false, error: 'server error' }, { status: 500 })
  }
}
