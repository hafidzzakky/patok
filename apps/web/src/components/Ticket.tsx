import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useSessionTicket } from '../api/queries'
import { PencilIcon, PlusIcon, TicketIcon } from './icons'
import { useToast } from './Toast'
import { Truncate } from './Truncate'

const PLANNER_HOSTS = ['tasks.office.com', 'planner.cloud.microsoft', 'tasks.microsoft.com']
const ID_RE = /^[A-Za-z0-9#][A-Za-z0-9_.#/-]{0,63}$/

export function isPlanner(u: URL) {
  const h = u.hostname.toLowerCase()
  return PLANNER_HOSTS.includes(h) || (/^teams\.(microsoft|cloud\.microsoft)/.test(h) && /planner/i.test(u.pathname))
}

/** How a ticket is shown: "Task Planner", "MIN-123" from a Jira-like link, the host, or the id itself. */
export function ticketInfo(t: string): { label: string; href?: string; planner: boolean } {
  if (!t.includes('://')) return { label: t, planner: false }
  try {
    const u = new URL(t)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return { label: t, planner: false }
    if (isPlanner(u)) return { label: 'Task Planner', href: t, planner: true }
    const last = u.pathname.split('/').filter(Boolean).pop() ?? ''
    return { label: /^[A-Z][A-Z0-9]+-\d+$/.test(last) ? last : u.hostname.replace(/^www\./, ''), href: t, planner: false }
  } catch {
    return { label: t, planner: false }
  }
}

/** Mirrors the API: an http(s) link, or a short id without spaces. '' is fine (no ticket). */
export function ticketError(t: string): string | null {
  t = t.trim()
  if (!t) return null
  if (t.includes('://')) {
    try {
      const u = new URL(t)
      if ((u.protocol === 'http:' || u.protocol === 'https:') && u.hostname) return null
    } catch {
      /* fall through */
    }
    return 'Link tidak valid. Tempel link task dari Planner.'
  }
  return ID_RE.test(t) ? null : 'Isi link task Planner, atau ID singkat tanpa spasi (mis. MIN-123).'
}

export function TicketLink({ ticket, className = '' }: { ticket: string; className?: string }) {
  if (!ticket) return null
  const { label, href } = ticketInfo(ticket)
  const body = (
    <>
      <TicketIcon width={13} height={13} className="shrink-0" />
      <Truncate text={label} />
    </>
  )
  const cls = `inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-base-content/10 bg-base-100 px-2 py-0.5 text-xs font-medium text-base-content/75 ${className}`
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`Buka ${label}: ${href}`}
      className={`${cls} hover:border-primary/40 hover:text-primary`}
      onClick={(e) => e.stopPropagation()}
    >
      {body}
    </a>
  ) : (
    <span className={cls} title={label}>
      {body}
    </span>
  )
}

/** The ticket of holder's session with an inline editor for the holder/admin. */
export function TicketField({
  env,
  holder,
  ticket,
  canEdit,
  onEditing,
}: {
  env: string
  holder: string
  ticket: string
  canEdit: boolean
  onEditing?: (editing: boolean) => void
}) {
  const [editing, setEditingState] = useState(false)
  const setEditing = (v: boolean) => {
    setEditingState(v)
    onEditing?.(v)
  }
  const [value, setValue] = useState(ticket)
  const save = useSessionTicket()
  const toast = useToast()
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (editing) input.current?.focus()
  }, [editing])
  const err = ticketError(value)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (err) return
    save.mutate(
      { name: env, holder, ticket: value.trim() },
      {
        onSuccess: () => {
          toast(value.trim() ? 'Tiket disimpan' : 'Tiket dihapus')
          setEditing(false)
        },
      },
    )
  }

  if (editing) {
    return (
      <form onSubmit={submit} className="w-full max-w-md space-y-1" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap gap-1.5">
          <input
            ref={input}
            className={`input input-sm w-full ${err ? 'input-error' : ''}`}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setEditing(false))}
            placeholder="Link task Planner atau MIN-123"
            aria-label="Tiket"
          />
          <button className="btn btn-sm btn-primary" disabled={!!err || save.isPending}>
            Simpan
          </button>
          <button type="button" className="btn btn-sm" onClick={() => setEditing(false)}>
            Batal
          </button>
        </div>
        {(err || save.error) && <p className="text-xs text-error">{err ?? save.error?.message}</p>}
      </form>
    )
  }
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1">
      <TicketLink ticket={ticket} />
      {canEdit && (
        <button
          type="button"
          className={`inline-flex shrink-0 items-center gap-1 rounded-full text-xs text-base-content/50 hover:text-primary ${ticket ? 'size-6 justify-center hover:bg-base-200' : 'px-1 py-0.5'}`}
          onClick={() => {
            setValue(ticket)
            setEditing(true)
          }}
          title={ticket ? 'Ubah tiket' : 'Tambah tiket'}
          aria-label={ticket ? 'Ubah tiket' : 'Tambah tiket'}
        >
          {ticket ? (
            <PencilIcon width={12} height={12} />
          ) : (
            <>
              <PlusIcon width={12} height={12} /> Tiket
            </>
          )}
        </button>
      )}
    </span>
  )
}
