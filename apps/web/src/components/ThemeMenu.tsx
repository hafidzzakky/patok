import { BRANDS, useThemePrefs, type Mode } from '../theme/brands'
import { MonitorIcon, MoonIcon, PaletteIcon, SunIcon } from './icons'
import { Segmented } from './Segmented'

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
      <div tabIndex={0} className="dropdown-content z-40 mt-2 w-[19rem] space-y-4 surface p-4 max-sm:fixed max-sm:inset-x-4 max-sm:top-14 max-sm:w-auto">
        <div>
          <p className="mb-2 text-[13px] font-medium text-base-content/60">Mode</p>
          <Segmented
            label="Mode"
            fill
            value={mode}
            onChange={setMode}
            options={MODES.map(({ id, label, icon: Icon }) => ({
              value: id,
              label: (
                <>
                  <Icon width={14} height={14} className="shrink-0" />
                  <span className="min-w-0 truncate text-[13px]">{label}</span>
                </>
              ),
            }))}
          />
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
                className={`size-7 rounded-full bg-(--brand-primary) ring-offset-2 ring-offset-base-100 transition-[transform,box-shadow] duration-150 hover:scale-110 active:scale-95 ${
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
