import { useEffect, useRef, useState } from 'react'

const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

/** Counts a number up to its value on first show and between values afterwards (ease-out, ~600ms). */
export function useCountTo(value: number, duration = 600) {
  const [shown, setShown] = useState(() => (reduced() ? value : 0))
  const from = useRef(shown)

  useEffect(() => {
    if (reduced()) {
      setShown(value)
      return
    }
    const start = performance.now()
    const a = from.current
    let raf = 0
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration)
      const eased = 1 - Math.pow(1 - p, 3)
      const v = Math.round(a + (value - a) * eased)
      from.current = v
      setShown(v)
      if (p < 1) raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [value, duration])

  return shown
}

/** True for ~900ms after `key` changes (not on first render): drives a one-off "this just changed" flash. */
export function useChanged(key: string, ms = 900) {
  const prev = useRef(key)
  const [changed, setChanged] = useState(false)
  useEffect(() => {
    if (prev.current === key) return
    prev.current = key
    setChanged(true)
    const id = setTimeout(() => setChanged(false), ms)
    return () => clearTimeout(id)
  }, [key, ms])
  return changed
}
