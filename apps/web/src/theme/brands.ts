import { useCallback, useEffect, useState } from 'react'

/** Brand presets defined in theme.css. 'indigo' is the default (no data-brand). */
export const BRANDS = [
  { id: 'indigo', label: 'Indigo' },
  { id: 'violet', label: 'Violet' },
  { id: 'fuchsia', label: 'Fuchsia' },
  { id: 'teal', label: 'Teal' },
  { id: 'sky', label: 'Sky' },
  { id: 'slate', label: 'Slate' },
] as const
export type BrandId = (typeof BRANDS)[number]['id']

export type Mode = 'system' | 'light' | 'dark'
const THEME_BY_MODE: Record<Mode, string | null> = { system: null, light: 'envlock', dark: 'envlock-dark' }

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
  if (brand === 'indigo') html.removeAttribute('data-brand')
  else html.setAttribute('data-brand', brand)
}

/** Per-viewer theme preferences (light/dark/system and brand color), persisted locally. */
export function useThemePrefs() {
  const [mode, setModeState] = useState<Mode>(() => (read('envlock.mode') as Mode) ?? 'system')
  const [brand, setBrandState] = useState<BrandId>(() => (read('envlock.brand') as BrandId) ?? 'indigo')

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
