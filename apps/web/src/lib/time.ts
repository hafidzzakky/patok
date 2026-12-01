import { useEffect, useState } from 'react'

/** Re-renders every `ms` so countdowns stay current between refetches. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(id)
  }, [ms])
  return now
}

export function formatDuration(minutes: number) {
  if (minutes < 1) return '< 1 mnt'
  // Round the total first; rounding only the remainder yields "1 jam 60 mnt".
  const total = Math.round(minutes)
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m} mnt`
  return m === 0 ? `${h} jam` : `${h} jam ${m} mnt`
}

/** Compact form for tight spots such as the radial progress: "3j 20m", "45m". */
export function formatShort(minutes: number) {
  const total = Math.max(0, Math.round(minutes))
  const h = Math.floor(total / 60)
  const m = total % 60
  if (h === 0) return `${m}m`
  return m === 0 ? `${h}j` : `${h}j ${m}m`
}

/** Minutes left on a claim; Infinity for claims without a time limit. */
export function remaining(expiresAt: string | null, now: number) {
  if (expiresAt === null) return Infinity
  return Math.max(0, (new Date(expiresAt).getTime() - now) / 60_000)
}

/** Splits "a, @b  c" into ["a", "b", "c"]. */
export function parseUsernames(s: string) {
  return s
    .split(/[\s,]+/)
    .map((u) => u.replace(/^@/, '').trim())
    .filter(Boolean)
}

const timeFmt = new Intl.DateTimeFormat('id-ID', { hour: '2-digit', minute: '2-digit' })
const dateTimeFmt = new Intl.DateTimeFormat('id-ID', {
  day: '2-digit',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export const clock = (iso: string) => timeFmt.format(new Date(iso))
export const dateTime = (iso: string) => dateTimeFmt.format(new Date(iso))

export function ago(iso: string, now: number) {
  const mins = (now - new Date(iso).getTime()) / 60_000
  if (mins < 1) return 'baru saja'
  if (mins < 60) return `${Math.floor(mins)} mnt lalu`
  if (mins < 60 * 24) return `${Math.floor(mins / 60)} jam lalu`
  return `${Math.floor(mins / 60 / 24)} hari lalu`
}

const dayFmt = new Intl.DateTimeFormat('id-ID', { weekday: 'long', day: 'numeric', month: 'long' })

/** "Hari ini", "Kemarin", or "Senin, 29 November" — for grouping an activity feed by day. */
export function dayLabel(iso: string, now: number) {
  const d = new Date(iso)
  const start = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const diff = Math.round((start(new Date(now)) - start(d)) / 86_400_000)
  if (diff === 0) return 'Hari ini'
  if (diff === 1) return 'Kemarin'
  return dayFmt.format(d)
}
