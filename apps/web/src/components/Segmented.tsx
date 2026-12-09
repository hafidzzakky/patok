import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

interface Option<T extends string> {
  value: T
  label: ReactNode
  title?: string
}

interface Props<T extends string> {
  options: Option<T>[]
  value: T
  onChange: (v: T) => void
  label: string
  className?: string
  /** Stretch every option to equal width (e.g. inside a menu). */
  fill?: boolean
}

/**
 * A segmented control whose one indicator slides to the chosen option, so the eye follows the
 * change instead of seeing two highlights blink.
 */
export function Segmented<T extends string>({ options, value, onChange, label, className = '', fill }: Props<T>) {
  const refs = useRef(new Map<T, HTMLButtonElement>())
  const [box, setBox] = useState<{ x: number; w: number } | null>(null)
  const [ready, setReady] = useState(false)

  useLayoutEffect(() => {
    const measure = () => {
      const el = refs.current.get(value)
      if (el) setBox({ x: el.offsetLeft, w: el.offsetWidth })
    }
    measure()
    // The first placement must not animate from 0; later moves do.
    const id = requestAnimationFrame(() => setReady(true))
    const ro = new ResizeObserver(measure)
    refs.current.forEach((el) => ro.observe(el))
    return () => {
      cancelAnimationFrame(id)
      ro.disconnect()
    }
  }, [value, options.length])

  return (
    <div role="tablist" aria-label={label} className={`relative flex gap-1 rounded-field bg-base-content/[0.06] p-1 backdrop-blur ${className}`}>
      {box && (
        <span
          aria-hidden
          className={`absolute top-1 bottom-1 left-0 rounded-[calc(var(--radius-field)-2px)] bg-base-100 shadow-xs ${
            ready ? 'transition-[transform,width] duration-[240ms] ease-[var(--ease)]' : ''
          }`}
          style={{ transform: `translateX(${box.x}px)`, width: box.w }}
        />
      )}
      {options.map((o) => (
        <button
          type="button"
          key={o.value}
          ref={(el) => {
            if (el) refs.current.set(o.value, el)
            else refs.current.delete(o.value)
          }}
          role="tab"
          aria-selected={o.value === value}
          title={o.title}
          onClick={(e) => {
            onChange(o.value)
            e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
          }}
          className={`relative z-10 flex h-8 shrink-0 items-center justify-center rounded-[calc(var(--radius-field)-2px)] whitespace-nowrap text-sm transition-colors duration-150 ${
            fill ? 'min-w-0 flex-1 basis-0 gap-1.5 px-2' : 'gap-2 px-3'
          } ${o.value === value ? 'font-medium text-base-content' : 'text-base-content/60 hover:text-base-content'}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}
