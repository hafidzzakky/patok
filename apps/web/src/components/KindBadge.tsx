import type { ServiceKind } from '../api/types'

export const KIND_LABEL: Record<ServiceKind, string> = { be: 'Backend', fe: 'Frontend', other: 'Lainnya' }

/** Small "BE" / "FE" tag next to a service name; nothing for "other". */
export function KindBadge({ kind, className = '' }: { kind?: ServiceKind; className?: string }) {
  if (!kind || kind === 'other') return null
  return (
    <span
      title={KIND_LABEL[kind]}
      className={`inline-block shrink-0 rounded px-1 text-[10px] leading-4 font-semibold tracking-wide ${
        kind === 'fe' ? 'bg-primary/10 text-primary' : 'bg-base-content/8 text-base-content/60'
      } ${className}`}
    >
      {kind.toUpperCase()}
    </span>
  )
}
