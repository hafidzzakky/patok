import { useMemo } from 'react'

/** Small deterministic PRNG so the same env always draws the same contours. */
function seeded(seed: string) {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => {
    h = Math.imul(h ^ (h >>> 15), 2246822507)
    h = Math.imul(h ^ (h >>> 13), 3266489909)
    return ((h ^= h >>> 16) >>> 0) / 4294967296
  }
}

/**
 * Topographic contour lines in the card's top right corner, like a field map. Drawn from the env
 * name, so every card has its own terrain; colored by status through `currentColor`.
 */
export function Topo({ seed }: { seed: string }) {
  const paths = useMemo(() => {
    const rand = seeded(seed)
    const cx = 230 + rand() * 30
    const cy = -10 + rand() * 30
    const k1 = 2 + Math.floor(rand() * 3)
    const k2 = 4 + Math.floor(rand() * 4)
    const p1 = rand() * Math.PI * 2
    const p2 = rand() * Math.PI * 2
    const out: string[] = []
    for (let ring = 1; ring <= 7; ring++) {
      const r = ring * 19 + rand() * 4
      const amp = 4 + ring * 1.6
      const pts: string[] = []
      for (let i = 0; i <= 72; i++) {
        const t = (i / 72) * Math.PI * 2
        const rr = r + amp * Math.sin(k1 * t + p1 + ring * 0.35) + amp * 0.5 * Math.sin(k2 * t + p2)
        pts.push(`${(cx + rr * Math.cos(t)).toFixed(1)},${(cy + rr * Math.sin(t) * 0.82).toFixed(1)}`)
      }
      out.push(`M${pts.join('L')}Z`)
    }
    return out
  }, [seed])

  return (
    <svg className="env-topo" viewBox="0 0 260 170" aria-hidden focusable="false">
      {paths.map((d, i) => (
        <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth={i === 2 ? 1.25 : 0.8} />
      ))}
    </svg>
  )
}

/** The env's number set large in outline ("dev-eva-003" → "003"), so a card is known at a glance. */
export function Watermark({ name }: { name: string }) {
  const digits = name.match(/(\d+)(?!.*\d)/)?.[1]
  const text = digits ?? name.replace(/[^a-z]/gi, '').slice(0, 3).toUpperCase()
  return (
    <span className="env-watermark" aria-hidden>
      {text}
    </span>
  )
}
