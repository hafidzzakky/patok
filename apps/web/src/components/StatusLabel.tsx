import { STATUS, type EnvStatus } from './status'

export function StatusLabel({ status, label }: { status: EnvStatus; label?: string }) {
  const s = STATUS[status]
  return (
    <span className={`inline-flex shrink-0 items-center gap-1.5 text-[13px] font-medium ${s.text}`}>
      <span className={`size-2 rounded-full ${s.dot}`} aria-hidden />
      {label ?? s.label}
    </span>
  )
}
