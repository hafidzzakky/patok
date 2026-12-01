import { STATUS, type EnvStatus } from './status'

export function StatusLabel({ status, label }: { status: EnvStatus; label?: string }) {
  const s = STATUS[status]
  return (
    // key: a new status crossfades in instead of just switching text.
    <span key={status} className={`swap-in inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium ${s.text}`}>
      <span className="relative flex size-2" aria-hidden>
        {status === 'expiring' && <span className={`dot-ping absolute inset-0 rounded-full ${s.dot}`} />}
        <span className={`relative size-2 rounded-full ${s.dot}`} />
      </span>
      {label ?? s.label}
    </span>
  )
}
