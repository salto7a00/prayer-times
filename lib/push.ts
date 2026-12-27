import * as webpush from 'web-push'

export type PushPayload = {
  title: string
  body: string
  url?: string
  tag?: string
  // Reminder type (adhan, prayer, dhikr, duha, qiyam, fast, wird, alarm).
  // The app uses it to pick the sound and the popup when it is running.
  kind?: string
}

export type PushTarget = {
  endpoint: string
  p256dh: string
  auth: string
}

export type PushResult = 'ok' | 'gone' | 'error'

export function hasVapidKeys(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY,
  )
}

// Sends one push message. "gone" means the subscription is no longer valid.
export async function sendPush(
  target: PushTarget,
  payload: PushPayload,
): Promise<PushResult> {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  const subject = process.env.VAPID_SUBJECT || 'mailto:admin@example.com'
  if (!publicKey || !privateKey) {
    throw new Error('VAPID keys are not set')
  }
  webpush.setVapidDetails(subject, publicKey, privateKey)

  try {
    await webpush.sendNotification(
      {
        endpoint: target.endpoint,
        keys: { p256dh: target.p256dh, auth: target.auth },
      },
      JSON.stringify(payload),
      { TTL: 3600, urgency: 'high' },
    )
    return 'ok'
  } catch (err) {
    const status = (err as { statusCode?: number }).statusCode
    if (status === 404 || status === 410) return 'gone'
    console.error('Push failed:', status, (err as Error).message)
    return 'error'
  }
}
