import { useCallback, useEffect, useState } from 'react'

/** Brand presets defined in theme.css. 'olive' is the default (no data-brand). */
export const BRANDS = [
  { id: 'olive', label: 'Olive army' },
  { id: 'blue', label: 'Biru' },
  { id: 'teal', label: 'Teal' },
  { id: 'graphite', label: 'Grafit' },
] as const
export type BrandId = (typeof BRANDS)[number]['id']
const DEFAULT_BRAND: BrandId = 'olive'
const isBrand = (v: string | null): v is BrandId => BRANDS.some((b) => b.id === v)

export type Mode = 'system' | 'light' | 'dark'
const THEME_BY_MODE: Record<Mode, string | null> = { system: null, light: 'envlock', dark: 'envlock-dark' }
const isMode = (v: string | null): v is Mode => v === 'system' || v === 'light' || v === 'dark'

const read = (k: string) => {
  try {
    return localStorage.getItem(k)
  } catch {
    return null
  }
}
const write = (k: string, v: string) => {
  try {
    localStorage.setItem(k, v)
  } catch {
    /* private mode etc. — preference just won't persist */
  }
}

function apply(mode: Mode, brand: BrandId) {
  const html = document.documentElement
  const theme = THEME_BY_MODE[mode]
  if (theme) html.setAttribute('data-theme', theme)
  else html.removeAttribute('data-theme')
  if (brand === DEFAULT_BRAND) html.removeAttribute('data-brand')
  else html.setAttribute('data-brand', brand)
}

/** Per-viewer theme preferences (light/dark/system and brand color), persisted locally. */
export function useThemePrefs() {
  const [mode, setModeState] = useState<Mode>(() => {
    const v = read('envlock.mode')
    return isMode(v) ? v : 'system'
  })
  // A saved preset that no longer exists (e.g. an old "indigo") falls back to the default.
  const [brand, setBrandState] = useState<BrandId>(() => {
    const v = read('envlock.brand')
    return isBrand(v) ? v : DEFAULT_BRAND
  })

  useEffect(() => apply(mode, brand), [mode, brand])

  const setMode = useCallback((m: Mode) => {
    write('envlock.mode', m)
    setModeState(m)
  }, [])
  const setBrand = useCallback((b: BrandId) => {
    write('envlock.brand', b)
    setBrandState(b)
  }, [])

  return { mode, brand, setMode, setBrand }
}
