import { NextResponse } from 'next/server'
import { hasVapidKeys } from '@/lib/push'
import { loadDevices } from '@/lib/store'

export const dynamic = 'force-dynamic'

// Returns what the client needs to know about the server setup:
// - publicKey: the public VAPID key (used to subscribe the browser), or null
// - vapid: whether both VAPID keys are set on the server
// - storageOk: whether the device store (Vercel Blob) is reachable
export async function GET() {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null
  let storageOk = true
  try {
    await loadDevices()
  } catch {
    storageOk = false
  }
  return NextResponse.json({
    publicKey,
    vapid: hasVapidKeys(),
    storageOk,
  })
}