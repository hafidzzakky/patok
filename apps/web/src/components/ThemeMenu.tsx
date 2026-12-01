import { BRANDS, useThemePrefs, type Mode } from '../theme/brands'
import { MonitorIcon, MoonIcon, PaletteIcon, SunIcon } from './icons'

const MODES: { id: Mode; label: string; icon: typeof SunIcon }[] = [
  { id: 'light', label: 'Terang', icon: SunIcon },
  { id: 'dark', label: 'Gelap', icon: MoonIcon },
  { id: 'system', label: 'Sistem', icon: MonitorIcon },
]

/** Lets each viewer pick light/dark and a brand color preset from theme/theme.css. */
export function ThemeMenu() {
  const { mode, brand, setMode, setBrand } = useThemePrefs()

  return (
    <div className="dropdown dropdown-end">
      <div tabIndex={0} role="button" className="btn btn-ghost btn-square h-10 min-h-10 w-10" aria-label="Tampilan">
        <PaletteIcon />
      </div>
      <div tabIndex={0} className="dropdown-content z-40 mt-2 w-64 space-y-4 rounded-box border border-base-300 bg-base-100 p-4">
        <div>
          <p className="mb-2 text-[13px] font-medium text-base-content/60">Mode</p>
          <div className="grid grid-cols-3 gap-1 rounded-field bg-base-200 p-1">
            {MODES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                aria-pressed={mode === id}
                className={`flex h-8 items-center justify-center gap-1.5 rounded-[calc(var(--radius-field)-2px)] text-[13px] transition-colors ${
                  mode === id ? 'bg-base-100 font-medium shadow-xs' : 'text-base-content/60 hover:text-base-content'
                }`}
                onClick={() => setMode(id)}
              >
                <Icon width={14} height={14} />
                {label}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-[13px] font-medium text-base-content/60">Warna utama</p>
          <div className="flex gap-2">
            {BRANDS.map((b) => (
              // data-brand scopes the preset's --brand-primary to this swatch, so it previews its own color.
              <button
                key={b.id}
                data-brand={b.id}
                title={b.label}
                aria-label={b.label}
                aria-pressed={brand === b.id}
                onClick={() => setBrand(b.id)}
                className={`size-7 rounded-full bg-(--brand-primary) ring-offset-2 ring-offset-base-100 ${
                  brand === b.id ? 'ring-2 ring-base-content/70' : 'hover:ring-1 hover:ring-base-content/30'
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
