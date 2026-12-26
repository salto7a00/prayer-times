import { promises as fs } from 'node:fs'
import path from 'node:path'
import { BlobNotFoundError, get, put } from '@vercel/blob'
import type { AppSettings } from './settings'

// One record per phone/browser that enabled notifications.
export type DeviceRecord = {
  endpoint: string
  p256dh: string
  auth: string
  settings: AppSettings
  sentKeys: string[]
  updatedAt: string
}

const BLOB_PATHNAME = 'data/devices.json'
const LOCAL_FILE = path.join(process.cwd(), '.data', 'devices.json')

// On Vercel the data lives in a Vercel Blob store (BLOB_READ_WRITE_TOKEN).
// On a local machine it falls back to .data/devices.json so the app can be
// tested without Vercel.
function storageMode(): 'blob' | 'local' {
  if (process.env.BLOB_READ_WRITE_TOKEN || process.env.BLOB_STORE_ID) {
    return 'blob'
  }
  if (process.env.VERCEL) {
    throw new Error('Vercel Blob store is not connected (BLOB_READ_WRITE_TOKEN is missing)')
  }
  return 'local'
}

export async function loadDevices(): Promise<DeviceRecord[]> {
  const mode = storageMode()

  if (mode === 'blob') {
    try {
      const res = await get(BLOB_PATHNAME, { access: 'private', useCache: false })
      if (!res || res.statusCode !== 200 || !res.stream) return []
      const parsed = JSON.parse(await new Response(res.stream).text())
      return Array.isArray(parsed) ? (parsed as DeviceRecord[]) : []
    } catch (err) {
      if (err instanceof BlobNotFoundError) return []
      throw err
    }
  }

  let text: string
  try {
    text = await fs.readFile(LOCAL_FILE, 'utf8')
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw err
  }
  const parsed = JSON.parse(text)
  return Array.isArray(parsed) ? (parsed as DeviceRecord[]) : []
}

export async function saveDevices(devices: DeviceRecord[]): Promise<void> {
  const mode = storageMode()
  const body = JSON.stringify(devices)

  if (mode === 'blob') {
    await put(BLOB_PATHNAME, body, {
      access: 'private',
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: 'application/json',
      cacheControlMaxAge: 60,
    })
    return
  }

  await fs.mkdir(path.dirname(LOCAL_FILE), { recursive: true })
  await fs.writeFile(LOCAL_FILE, body, 'utf8')
}
