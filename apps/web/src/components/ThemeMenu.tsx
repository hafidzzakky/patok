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
      <div tabIndex={0} role="button" className="btn btn-ghost btn-square" aria-label="Tampilan">
        <PaletteIcon />
      </div>
      <div tabIndex={0} className="dropdown-content z-40 mt-2 w-64 space-y-4 rounded-box border border-base-300 bg-base-100 p-4 shadow-lg">
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/50">Mode</p>
          <div className="grid grid-cols-3 gap-1">
            {MODES.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                className={`btn btn-sm px-1 ${mode === id ? 'btn-primary' : 'btn-ghost bg-base-200'}`}
                onClick={() => setMode(id)}
                title={label}
              >
                <Icon width={15} height={15} />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-base-content/50">Warna utama</p>
          <div className="grid grid-cols-6 gap-2">
            {BRANDS.map((b) => (
              // data-brand scopes the preset's --brand-primary to this swatch, so it previews its own color.
              <button
                key={b.id}
                data-brand={b.id}
                title={b.label}
                aria-label={b.label}
                aria-pressed={brand === b.id}
                onClick={() => setBrand(b.id)}
                className={`size-8 rounded-full bg-(--brand-primary) ring-offset-2 ring-offset-base-100 transition hover:scale-110 ${
                  brand === b.id ? 'ring-2 ring-base-content' : ''
                }`}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
