import type { Metadata } from 'next'
import QuranApp from './quran-app'

export const metadata: Metadata = {
  title: 'المصحف | مواعيد الصلاة والأذكار',
}

export default function QuranPage() {
  return <QuranApp />
}
