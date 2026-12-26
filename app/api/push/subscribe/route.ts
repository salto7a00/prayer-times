import { NextResponse } from 'next/server'
import { sanitizeSettings } from '@/lib/settings'
import { loadDevices, saveDevices } from '@/lib/store'

type SubscribeBody = {
  subscription?: {
    endpoint?: unknown
    keys?: { p256dh?: unknown; auth?: unknown }
  }
  settings?: unknown
}

// Saves this device's push subscription and a copy of its settings.
export async function POST(req: Request) {
  let body: SubscribeBody
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 })
  }

  const endpoint = body?.subscription?.endpoint
  const p256dh = body?.subscription?.keys?.p256dh
  const authKey = body?.subscription?.keys?.auth
  if (
    typeof endpoint !== 'string' ||
    !endpoint.startsWith('http') ||
    endpoint.length > 2000 ||
    typeof p256dh !== 'string' ||
    typeof authKey !== 'string'
  ) {
    return NextResponse.json({ error: 'invalid subscription' }, { status: 400 })
  }

  const settings = sanitizeSettings(body.settings)
  if (!settings) {
    return NextResponse.json({ error: 'invalid settings' }, { status: 400 })
  }

  try {
    const devices = await loadDevices()
    const existing = devices.find((d) => d.endpoint === endpoint)
    if (existing) {
      existing.p256dh = p256dh
      existing.auth = authKey
      existing.settings = settings
      existing.updatedAt = new Date().toISOString()
    } else {
      devices.push({
        endpoint,
        p256dh,
        auth: authKey,
        settings,
        sentKeys: [],
        updatedAt: new Date().toISOString(),
      })
    }
    await saveDevices(devices)
  } catch (err) {
    console.error('Save subscription failed:', (err as Error).message)
    return NextResponse.json({ error: 'storage error' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}

// Removes this device's subscription (notifications turned off).
export async function DELETE(req: Request) {
  let body: { endpoint?: unknown }
  try {
    body = await req.json()
  } catch {
    return NextResponse.json({ error: 'bad request' }, { status: 400 })
  }
  if (typeof body?.endpoint !== 'string') {
    return NextResponse.json({ error: 'missing endpoint' }, { status: 400 })
  }

  try {
    const devices = await loadDevices()
    const next = devices.filter((d) => d.endpoint !== body.endpoint)
    if (next.length !== devices.length) await saveDevices(next)
  } catch (err) {
    console.error('Remove subscription failed:', (err as Error).message)
    return NextResponse.json({ error: 'storage error' }, { status: 500 })
  }

  return NextResponse.json({ ok: true })
}
