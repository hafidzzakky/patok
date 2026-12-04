import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { useBranchSearch, usePeopleSearch } from '../api/queries'
import type { Person } from '../api/types'
import { Avatar } from './Avatar'
import { BranchIcon, SearchIcon, XIcon } from './icons'
import { Truncate } from './Truncate'

function useDebounced<T>(value: T, ms = 250) {
  const [v, setV] = useState(value)
  useEffect(() => {
    const id = setTimeout(() => setV(value), ms)
    return () => clearTimeout(id)
  }, [value, ms])
  return v
}

/** Shared dropdown list for the comboboxes below: keyboard navigable, closes on blur. */
function Suggestions<T>({
  id,
  open,
  items,
  active,
  onPick,
  render,
  empty,
  footer,
  loading,
}: {
  id: string
  open: boolean
  items: T[]
  active: number
  onPick: (item: T) => void
  render: (item: T) => ReactNode
  empty: string
  footer?: ReactNode
  loading?: boolean
}) {
  if (!open) return null
  return (
    <div className="surface absolute inset-x-0 top-full z-20 mt-1 overflow-hidden p-1 shadow-lg">
      <ul id={id} role="listbox" className="max-h-64 overflow-y-auto">
        {items.map((item, i) => (
          <li
            key={i}
            role="option"
            aria-selected={i === active}
            // mousedown, not click: fires before the input's blur closes the list
            onMouseDown={(e) => {
              e.preventDefault()
              onPick(item)
            }}
            className={`flex min-w-0 cursor-pointer items-center gap-2.5 rounded-field px-2.5 py-2 text-sm ${
              i === active ? 'bg-primary/10' : 'hover:bg-base-content/5'
            }`}
          >
            {render(item)}
          </li>
        ))}
        {items.length === 0 && (
          <li className="px-2.5 py-2 text-sm text-base-content/55">
            {loading ? <span className="loading loading-dots loading-xs" /> : empty}
          </li>
        )}
      </ul>
      {footer && <div className="border-t border-base-content/8 px-2.5 pt-2 pb-1 text-xs text-base-content/55">{footer}</div>}
    </div>
  )
}

function useListKeys<T>(items: T[], onPick: (item: T) => void, setOpen: (o: boolean) => void) {
  const [active, setActive] = useState(0)
  useEffect(() => setActive(0), [items])
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setOpen(true)
      setActive((a) => Math.min(a + 1, items.length - 1))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((a) => Math.max(a - 1, 0))
    } else if (e.key === 'Escape') {
      setOpen(false)
    } else if (e.key === 'Enter' && items[active] !== undefined) {
      e.preventDefault()
      onPick(items[active])
    }
  }
  return { active, onKeyDown }
}

const usernameRe = /^[A-Za-z0-9_.-]{1,64}$/

// ---------------------------------------------------------------- people

/**
 * Choose GitLab users (e.g. team members on a claim): search GitLab as the signed-in user, show
 * avatars, keep the choices as removable chips. A username typed in full can be added with Enter.
 */
export function PeoplePicker({
  value,
  onChange,
  exclude = [],
  placeholder = 'Cari nama atau username GitLab',
  autoFocus,
}: {
  value: string[]
  onChange: (next: string[]) => void
  exclude?: string[]
  placeholder?: string
  autoFocus?: boolean
}) {
  const id = useId()
  const [text, setText] = useState('')
  const [open, setOpen] = useState(false)
  const query = useDebounced(text.trim().replace(/^@/, ''))
  const search = usePeopleSearch(query)
  const taken = new Set([...value, ...exclude].map((u) => u.toLowerCase()))
  const items = (search.data?.items ?? []).filter((p) => !taken.has(p.username.toLowerCase()))

  const add = (username: string) => {
    if (!taken.has(username.toLowerCase())) onChange([...value, username])
    setText('')
  }
  const { active, onKeyDown } = useListKeys<Person>(items, (p) => add(p.username), setOpen)

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label="Anggota terpilih">
          {value.map((u) => (
            <li key={u} className="swap-in flex max-w-full items-center gap-1.5 rounded-full border border-base-content/10 bg-base-100 py-0.5 pr-0.5 pl-0.5">
              <Avatar username={u} size="xs" />
              <Truncate text={`@${u}`} className="text-[13px]" />
              <button
                type="button"
                onClick={() => onChange(value.filter((x) => x !== u))}
                className="grid size-5 shrink-0 place-items-center rounded-full text-base-content/45 hover:bg-error/10 hover:text-error"
                aria-label={`Hapus @${u}`}
              >
                <XIcon width={11} height={11} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <label className="input w-full">
          <SearchIcon width={16} height={16} className="shrink-0 opacity-50" />
          <input
            role="combobox"
            aria-expanded={open}
            aria-controls={id}
            autoFocus={autoFocus}
            value={text}
            placeholder={placeholder}
            onChange={(e) => {
              setText(e.target.value)
              setOpen(true)
            }}
            onFocus={() => setOpen(true)}
            onBlur={() => setOpen(false)}
            onKeyDown={(e) => {
              const t = text.trim().replace(/^@/, '')
              // Results still belong to an earlier query (debounce pending or a fetch in flight):
              // Enter must not pick one of them. Add the typed username as-is, or wait.
              const stale = query !== t || search.isPlaceholderData || search.isFetching
              if (e.key === 'Enter' && (items.length === 0 || stale)) {
                e.preventDefault()
                if (usernameRe.test(t)) add(t)
                return
              }
              if (e.key === 'Backspace' && text === '' && value.length) onChange(value.slice(0, -1))
              onKeyDown(e)
            }}
          />
        </label>
        <Suggestions
          id={id}
          open={open && (text.length > 0 || items.length > 0)}
          items={items}
          active={active}
          loading={search.isFetching}
          onPick={(p) => add(p.username)}
          empty={usernameRe.test(text.trim().replace(/^@/, '')) ? `Tekan Enter untuk menambah @${text.trim().replace(/^@/, '')}` : 'Tidak ada yang cocok'}
          render={(p) => (
            <>
              <Avatar username={p.username} src={p.avatarUrl} size="sm" />
              <div className="min-w-0">
                <Truncate text={p.name || p.username} className="font-medium" />
                <Truncate text={`@${p.username}`} className="text-xs text-base-content/55" />
              </div>
            </>
          )}
          footer={
            search.data?.source === 'patok'
              ? search.data.needsRelogin
                ? 'Hasil dari orang yang sudah pernah memakai Patok. Masuk ulang dengan GitLab untuk mencari semua user GitLab.'
                : 'Mode dev: hasil dari orang yang sudah pernah memakai Patok.'
              : undefined
          }
        />
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- branches

/** Branch name with suggestions from the service's GitLab project; any name can still be typed. */
export function BranchCombobox({
  project,
  value,
  onChange,
}: {
  project?: string
  value: string
  onChange: (v: string) => void
}) {
  const id = useId()
  const [open, setOpen] = useState(false)
  const typed = useRef(false)
  const query = useDebounced(value.trim())
  const search = useBranchSearch(project, typed.current ? query : '')
  const items = (search.data?.items ?? []).filter((b) => b !== value)
  const pick = (b: string) => {
    onChange(b)
    typed.current = false
    setOpen(false)
  }
  const { active, onKeyDown } = useListKeys<string>(items, pick, setOpen)

  return (
    <div className="relative">
      <label className="input w-full">
        <BranchIcon width={16} height={16} className="shrink-0 opacity-50" />
        <input
          role="combobox"
          aria-expanded={open}
          aria-controls={id}
          className="font-mono"
          value={value}
          placeholder={project ? 'Cari branch…' : 'feat/payment-retry'}
          onChange={(e) => {
            typed.current = true
            onChange(e.target.value)
            setOpen(true)
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => setOpen(false)}
          onKeyDown={onKeyDown}
        />
      </label>
      <Suggestions
        id={id}
        open={open && !!project}
        items={items}
        active={active}
        loading={search.isFetching}
        onPick={pick}
        empty={value ? 'Tidak ada branch yang cocok; nama yang diketik tetap dipakai' : 'Belum ada branch'}
        render={(b) => (
          <>
            <BranchIcon width={14} height={14} className="shrink-0 text-base-content/45" />
            <Truncate text={b} className="font-mono text-[13px]" />
          </>
        )}
        footer={
          search.data?.source === 'patok'
            ? search.data.needsRelogin
              ? 'Saran dari riwayat Patok. Masuk ulang dengan GitLab untuk mencari semua branch.'
              : 'Mode dev: saran dari riwayat claim dan deploy.'
            : project
              ? <span className="font-mono">{project}</span>
              : undefined
        }
      />
    </div>
  )
}
