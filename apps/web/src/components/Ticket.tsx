import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useMe, useSessionTicket } from '../api/queries'
import type { Claim } from '../api/types'
import { PencilIcon, PlusIcon, TicketIcon } from './icons'
import { useToast } from './Toast'
import { Truncate } from './Truncate'

/** A claim's ticket: the code shown on cards (ITSM-1234) and an optional link. */
export interface Ticket {
  code: string
  url: string
}

export const NO_TICKET: Ticket = { code: '', url: '' }
export const ticketOf = (c: Pick<Claim, 'ticket' | 'ticketUrl'>): Ticket => ({ code: c.ticket ?? '', url: c.ticketUrl ?? '' })
export const hasTicket = (t: Ticket) => !!(t.code || t.url)

const PLANNER_HOSTS = ['tasks.office.com', 'planner.cloud.microsoft', 'tasks.microsoft.com']
const CODE_RE = /^[A-Za-z0-9#][A-Za-z0-9_.#/-]{0,63}$/

function isPlanner(u: URL) {
  const h = u.hostname.toLowerCase()
  return PLANNER_HOSTS.includes(h) || (/^teams\.(microsoft|cloud\.microsoft)/.test(h) && /planner/i.test(u.pathname))
}

function parseUrl(s: string): URL | null {
  try {
    const u = new URL(s)
    return u.protocol === 'http:' || u.protocol === 'https:' ? u : null
  } catch {
    return null
  }
}

/** The ticket URL template from the server config (TICKET_URL_TEMPLATE), e.g. https://itsm/browse/{code}. */
export function useTicketTemplate() {
  return useMe().data?.policy.ticketUrlTemplate ?? ''
}

/** Label: the code, else "Task Planner" or the link's host. Href: the link, else the code in the template. */
export function ticketInfo(t: Ticket, template = ''): { label: string; href?: string } {
  const u = t.url ? parseUrl(t.url) : null
  const label = t.code || (u ? (isPlanner(u) ? 'Task Planner' : u.hostname.replace(/^www\./, '')) : '')
  const href = u ? t.url : t.code && template.includes('{code}') ? template.replaceAll('{code}', encodeURIComponent(t.code)) : undefined
  return { label, href }
}

/** Mirrors the API checks. */
export function ticketError(t: Ticket): string | null {
  const code = t.code.trim()
  const url = t.url.trim()
  if (url && !parseUrl(url)) return 'Link tidak valid; tempel link yang diawali https://'
  if (code && !code.includes('://') && !CODE_RE.test(code)) return 'Kode tiket tanpa spasi, mis. ITSM-1234.'
  if (code.includes('://') && !parseUrl(code)) return 'Isi kode tiket, mis. ITSM-1234; link-nya di kolom sebelah.'
  return null
}

export function TicketLink({ ticket, compact = false, className = '' }: { ticket: Ticket; compact?: boolean; className?: string }) {
  const template = useTicketTemplate()
  if (!hasTicket(ticket)) return null
  const { label, href } = ticketInfo(ticket, template)
  const body = (
    <>
      <TicketIcon width={compact ? 12 : 13} height={compact ? 12 : 13} className="shrink-0" />
      <Truncate text={label} className={ticket.code ? 'font-mono' : ''} />
    </>
  )
  const cls = `inline-flex max-w-full min-w-0 items-center gap-1.5 rounded-full border border-base-content/10 bg-base-100 font-medium text-base-content/75 ${compact ? 'px-1.5 py-px text-[11px]' : 'px-2 py-0.5 text-xs'} ${className}`
  return href ? (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      title={`Buka tiket ${label}`}
      className={`${cls} hover:border-primary/40 hover:text-primary`}
      onClick={(e) => e.stopPropagation()}
    >
      {body}
    </a>
  ) : (
    <span className={cls} title={`Tiket ${label}`}>
      {body}
    </span>
  )
}

/** Code + link inputs, used by the claim dialog and the inline editor. */
export function TicketInputs({
  value,
  onChange,
  size = 'md',
  autoFocus = false,
}: {
  value: Ticket
  onChange: (t: Ticket) => void
  size?: 'sm' | 'md'
  autoFocus?: boolean
}) {
  const template = useTicketTemplate()
  const ref = useRef<HTMLInputElement>(null)
  useEffect(() => {
    if (autoFocus) ref.current?.focus()
  }, [autoFocus])
  const cls = `input ${size === 'sm' ? 'input-sm' : ''}`
  return (
    <div className="flex flex-wrap gap-1.5">
      <input
        ref={ref}
        className={`${cls} min-w-0 flex-[1_1_8rem] font-mono`}
        value={value.code}
        onChange={(e) => onChange({ ...value, code: e.target.value })}
        placeholder="ITSM-1234"
        aria-label="Kode tiket"
        autoComplete="off"
      />
      <input
        className={`${cls} min-w-0 flex-[2_1_12rem]`}
        value={value.url}
        onChange={(e) => onChange({ ...value, url: e.target.value })}
        placeholder={template ? 'Link (opsional, otomatis dari kode)' : 'Link tiket / task Planner (opsional)'}
        aria-label="Link tiket"
        inputMode="url"
        autoComplete="off"
      />
    </div>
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
  ticket: Ticket
  canEdit: boolean
  onEditing?: (editing: boolean) => void
}) {
  const [editing, setEditingState] = useState(false)
  const setEditing = (v: boolean) => {
    setEditingState(v)
    onEditing?.(v)
  }
  const [value, setValue] = useState<Ticket>(ticket)
  const save = useSessionTicket()
  const toast = useToast()
  const err = ticketError(value)

  function submit(e: FormEvent) {
    e.preventDefault()
    if (err) return
    const next = { code: value.code.trim(), url: value.url.trim() }
    save.mutate(
      { name: env, holder, ticket: next.code, ticketUrl: next.url },
      {
        onSuccess: () => {
          toast(hasTicket(next) ? 'Tiket disimpan' : 'Tiket dihapus')
          setEditing(false)
        },
      },
    )
  }

  if (editing) {
    return (
      <form
        onSubmit={submit}
        className="w-full max-w-md space-y-1.5"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), setEditing(false))}
      >
        <TicketInputs value={value} onChange={setValue} size="sm" autoFocus />
        <div className="flex gap-1.5">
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
  const has = hasTicket(ticket)
  return (
    <span className="inline-flex max-w-full min-w-0 items-center gap-1">
      <TicketLink ticket={ticket} />
      {canEdit && (
        <button
          type="button"
          className={`inline-flex shrink-0 items-center gap-1 rounded-full text-xs text-base-content/50 hover:text-primary ${has ? 'size-6 justify-center hover:bg-base-200' : 'px-1 py-0.5'}`}
          onClick={() => {
            setValue(ticket)
            setEditing(true)
          }}
          title={has ? 'Ubah tiket' : 'Tambah tiket'}
          aria-label={has ? 'Ubah tiket' : 'Tambah tiket'}
        >
          {has ? (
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
