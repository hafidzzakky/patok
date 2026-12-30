import { useMemo, useState, type CSSProperties, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { useCreateEnvironment, useCreateService, useDeleteService, useEnvironments, useGroups, useImportServices, useServices, useUpdateEnvironment, useUpdateService, useUpsertGroup } from '../api/queries'
import type { Environment, Group, ServiceKind } from '../api/types'
import { KIND_LABEL } from '../components/KindBadge'
import { Avatar } from '../components/Avatar'
import { PlusIcon, SearchIcon, ServerIcon, UsersIcon, XIcon } from '../components/icons'
import { Modal } from '../components/Modal'
import { claimName } from '../components/status'
import { useToast } from '../components/Toast'
import { Truncate } from '../components/Truncate'
import { useCountTo } from '../lib/motion'
import { clock, useNow } from '../lib/time'

type GroupDraft = { slug: string; name: string; isNew: boolean } | null

export function Admin() {
  const groups = useGroups()
  const envs = useEnvironments(undefined, true)
  const [query, setQuery] = useState('')
  const [addEnvFor, setAddEnvFor] = useState<string | null>(null)
  const [groupDraft, setGroupDraft] = useState<GroupDraft>(null)

  const all = envs.data ?? []
  const counts = {
    total: all.length,
    active: all.filter((e) => e.active).length,
    inactive: all.filter((e) => !e.active).length,
    groups: groups.data?.length ?? 0,
  }

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return all
    return all.filter(
      (e) => e.name.includes(q) || e.namespace.toLowerCase().includes(q) || e.url.toLowerCase().includes(q),
    )
  }, [all, query])

  if (envs.isPending || groups.isPending) {
    return (
      <div className="space-y-6">
        <div className="skeleton h-24 rounded-box" />
        <div className="skeleton h-96 rounded-box" />
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <div className="enter flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Admin</h1>
          <p className="mt-1 text-base-content/60">Kelola environment, group, dan notifikasi Teams. Perubahan langsung berlaku.</p>
        </div>
        <div className="flex gap-2">
          <button
            className="btn h-11 border-base-300 bg-base-100 hover:border-base-content/30 hover:bg-base-200"
            onClick={() => setGroupDraft({ slug: '', name: '', isNew: true })}
          >
            <UsersIcon width={16} height={16} className="btn-nudge" />
            Tambah group
          </button>
          <button className="btn btn-primary h-11" onClick={() => setAddEnvFor(groups.data?.[0]?.slug ?? '')}>
            <PlusIcon width={16} height={16} className="btn-nudge" />
            Tambah environment
          </button>
        </div>
      </div>

      <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: 'Environment', value: counts.total, hint: 'terdaftar' },
          { label: 'Aktif', value: counts.active, hint: 'bisa di-claim', dot: 'bg-success' },
          { label: 'Nonaktif', value: counts.inactive, hint: 'disembunyikan dari dashboard', dot: 'bg-base-content/30' },
          { label: 'Group', value: counts.groups, hint: 'project / tim' },
        ].map((t, i) => (
          <Stat key={t.label} {...t} index={1 + i * 0.5} />
        ))}
      </dl>

      <div className="enter flex flex-wrap items-center justify-between gap-3" style={{ '--i': 3 } as CSSProperties}>
        <h2 className="text-lg font-semibold">Environment per group</h2>
        <label className="input input-sm h-9 w-full bg-base-100/80 backdrop-blur sm:w-72">
          <SearchIcon width={16} height={16} className="opacity-50" />
          <input type="search" placeholder="Cari nama, namespace, atau URL" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>

      <div className="space-y-6">
        {groups.data?.map((g, i) => (
          <GroupPanel
            key={g.slug}
            group={g}
            envs={filtered.filter((e) => e.group === g.slug)}
            total={all.filter((e) => e.group === g.slug).length}
            filtering={!!query.trim()}
            index={4 + i}
            onAddEnv={() => setAddEnvFor(g.slug)}
            onEdit={() => setGroupDraft({ slug: g.slug, name: g.name, isNew: false })}
          />
        ))}
      </div>

      <AddEnvironmentModal
        groupSlug={addEnvFor}
        groups={groups.data ?? []}
        onClose={() => setAddEnvFor(null)}
      />
      <GroupModal draft={groupDraft} onClose={() => setGroupDraft(null)} />
    </div>
  )
}

function Stat({ label, value, hint, dot, index }: { label: string; value: number; hint: string; dot?: string; index: number }) {
  const shown = useCountTo(value)
  return (
    <div className="enter surface min-w-0 px-4 py-3.5" style={{ '--i': index } as CSSProperties}>
      <dt className="flex items-center gap-1.5 text-[13px] text-base-content/55">
        {dot && <span className={`size-2 rounded-full ${dot}`} aria-hidden />}
        {label}
      </dt>
      <dd className="tabular mt-0.5 text-xl font-semibold">{shown}</dd>
      <dd className="truncate text-xs text-base-content/50">{hint}</dd>
    </div>
  )
}

// ---------------------------------------------------------------- group panel

function GroupPanel({
  group,
  envs,
  total,
  filtering,
  index,
  onAddEnv,
  onEdit,
}: {
  group: Group
  envs: Environment[]
  total: number
  filtering: boolean
  index: number
  onAddEnv: () => void
  onEdit: () => void
}) {
  // Hidden rather than unmounted while a search excludes it, so clearing the search does not
  // replay the panel's entrance.
  return (
    <section
      aria-labelledby={`g-${group.slug}`}
      hidden={filtering && envs.length === 0}
      className="enter surface overflow-hidden"
      style={{ '--i': index } as CSSProperties}
    >
      <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-base-content/8 px-5 py-4">
        <div className="min-w-0">
          <h3 id={`g-${group.slug}`} className="flex min-w-0 items-baseline gap-2 text-base font-semibold">
            <Truncate text={group.name} />
            <span className="shrink-0 font-mono text-xs font-normal text-base-content/45">{group.slug}</span>
          </h3>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-base-content/55">
            <span className="tabular">{total} environment</span>
            <span className="flex items-center gap-1.5">
              <span className={`size-1.5 rounded-full ${group.hasWebhook ? 'bg-success' : 'bg-base-content/30'}`} aria-hidden />
              {group.hasWebhook ? 'Webhook Teams sendiri' : 'Webhook Teams default'}
            </span>
          </p>
        </div>
        <div className="ml-auto flex gap-2">
          <button className="btn btn-sm h-9 border-base-300 bg-base-100 font-normal hover:border-base-content/30 hover:bg-base-200" onClick={onEdit}>
            Edit group
          </button>
          <button className="btn btn-sm h-9 border-base-300 bg-base-100 font-normal hover:border-base-content/30 hover:bg-base-200" onClick={onAddEnv}>
            <PlusIcon width={14} height={14} /> Env
          </button>
        </div>
      </header>

      {envs.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-base-content/55">Belum ada environment di group ini.</p>
      ) : (
        <ul className="divide-y divide-base-content/8">
          <li className="hidden grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_minmax(0,1fr)_auto] gap-4 px-5 py-2 text-xs font-medium text-base-content/50 md:grid">
            <span>Environment</span>
            <span>URL aplikasi</span>
            <span>Saat ini</span>
            <span className="w-16 text-right">Aktif</span>
          </li>
          {envs.map((e) => (
            <EnvRow key={e.name} env={e} />
          ))}
        </ul>
      )}
      <ServicesList group={group} />
    </section>
  )
}

/** The group's services (GitLab projects). Pipelines add theirs on first deploy; admins can add or remove. */
function ServicesList({ group }: { group: Group }) {
  const services = useServices(group.slug)
  const create = useCreateService()
  const remove = useDeleteService()
  const updateSvc = useUpdateService()
  const toast = useToast()
  const [project, setProject] = useState('')
  const [importing, setImporting] = useState(false)

  function add(e: FormEvent) {
    e.preventDefault()
    create.mutate(
      { group: group.slug, project },
      {
        onSuccess: (sv) => {
          toast(`Service ${sv.name} ditambahkan ke ${group.name}`)
          setProject('')
        },
      },
    )
  }

  return (
    <div className="border-t border-base-content/8 bg-base-content/[0.015] px-5 py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="flex items-center gap-2 text-sm font-semibold">
          <ServerIcon width={15} height={15} /> Service
          <span className="font-normal text-base-content/50">{services.data?.length ?? 0}</span>
        </h4>
        <p className="text-xs text-base-content/50">Otomatis terdaftar saat pertama kali di-deploy lewat pipeline.</p>
      </div>
      {services.data && services.data.length > 0 && (
        <ul className="mt-3 flex flex-wrap gap-2">
          {services.data.map((sv) => (
            <li
              key={sv.id}
              className="flex max-w-full items-center gap-2 rounded-field border border-base-content/10 bg-base-100 py-1 pr-1 pl-2.5"
              title={sv.project}
            >
              <div className="min-w-0">
                <Truncate text={sv.name} className="text-sm font-medium" />
                <Truncate text={sv.project} className="font-mono text-[11px] text-base-content/50" />
              </div>
              {sv.source === 'ci' && <span className="shrink-0 rounded bg-base-content/8 px-1.5 text-[11px] text-base-content/60">CI</span>}
              <select
                className="select select-xs h-7 w-auto shrink-0 border-base-content/10 pr-6 text-xs"
                value={sv.kind}
                aria-label={`Tipe ${sv.name}`}
                title="Tipe service (ditebak dari path GitLab)"
                onChange={(e) =>
                  updateSvc.mutate(
                    { id: sv.id, kind: e.target.value as ServiceKind },
                    {
                      onSuccess: (r) => toast(`${r.name} sekarang ${KIND_LABEL[r.kind]}`),
                      onError: (err) => toast(err.message, 'error'),
                    },
                  )
                }
              >
                <option value="be">BE</option>
                <option value="fe">FE</option>
                <option value="other">Lainnya</option>
              </select>
              <button
                className="grid size-7 shrink-0 place-items-center rounded-full text-base-content/45 hover:bg-error/10 hover:text-error"
                aria-label={`Hapus service ${sv.name}`}
                disabled={remove.isPending}
                onClick={() => {
                  if (confirm(`Hapus service ${sv.name}? Riwayat claim lamanya tetap ada.`))
                    remove.mutate(sv.id, {
                      onSuccess: () => toast(`Service ${sv.name} dihapus`, 'info'),
                      onError: (err) => toast(err.message, 'error'),
                    })
                }}
              >
                <XIcon width={13} height={13} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form onSubmit={add} className="mt-3 flex flex-wrap gap-2">
        <input
          className="input input-sm h-9 min-w-0 flex-1 basis-full font-mono sm:basis-0"
          value={project}
          onChange={(e) => setProject(e.target.value)}
          placeholder={`${group.slug}/backend/payment-svc`}
          aria-label={`Project GitLab baru untuk ${group.name}`}
        />
        <button className="btn btn-sm h-9 border-base-300 bg-base-100 hover:border-base-content/30 hover:bg-base-200" disabled={!project.trim() || create.isPending}>
          <PlusIcon width={14} height={14} /> Service
        </button>
        <button
          type="button"
          className="btn btn-sm h-9 border-base-300 bg-base-100 hover:border-base-content/30 hover:bg-base-200"
          onClick={() => setImporting(true)}
          title="Daftarkan banyak service sekaligus dari JSON"
        >
          Import JSON
        </button>
      </form>
      {create.error && <p className="mt-2 text-sm text-error">{create.error.message}</p>}
      <ImportServicesModal group={group} open={importing} onClose={() => setImporting(false)} />
    </div>
  )
}

const IMPORT_EXAMPLE = (slug: string) => `[
  "${slug}/backend/payment-svc",
  "${slug}/backend/cart-svc",
  { "project": "${slug}/core/ledger", "kind": "be", "name": "ledger" }
]`

/**
 * Many services at once, for teams whose BE services are too many to add by hand. A list is for
 * this group; an object keyed by group slug fills several groups. Existing services are kept.
 */
function ImportServicesModal({ group, open, onClose }: { group: Group; open: boolean; onClose: () => void }) {
  const run = useImportServices()
  const toast = useToast()
  const [text, setText] = useState('')
  const [parseError, setParseError] = useState('')

  function close() {
    setText('')
    setParseError('')
    run.reset()
    onClose()
  }

  async function pickFile(file: File | undefined) {
    if (file) setText(await file.text())
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    let data: unknown
    try {
      data = JSON.parse(text)
    } catch (err) {
      setParseError(`JSON tidak valid: ${(err as Error).message}`)
      return
    }
    const body = Array.isArray(data) ? { [group.slug]: data } : data
    if (!body || typeof body !== 'object' || Object.values(body).some((v) => !Array.isArray(v))) {
      setParseError('Isi berupa daftar service, atau objek {"<group>": [daftar service]}.')
      return
    }
    setParseError('')
    run.mutate(body as Record<string, unknown[]>, {
      onSuccess: (res) => {
        const n = (s: string) => res.filter((r) => r.status === s).length
        toast(`${n('created')} service ditambahkan, ${n('updated')} diperbarui, ${n('unchanged')} sudah ada`)
        close()
      },
    })
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={`Import service ${group.name}`}
      description="Daftarkan banyak service sekaligus. Service yang sudah ada tetap; name atau kind yang diisi akan memperbaruinya."
    >
      <form onSubmit={submit} className="space-y-4">
        <label className="block min-w-0 space-y-1.5">
          <span className="text-sm font-medium">JSON</span>
          <textarea
            className="textarea h-48 w-full font-mono text-[13px] leading-relaxed"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={IMPORT_EXAMPLE(group.slug)}
            spellCheck={false}
            aria-label={`Daftar service ${group.name} dalam JSON`}
          />
          <span className="block text-xs text-base-content/50">
            Tiap item: path project GitLab, atau {'{ "project", "name", "kind": "be" | "fe" | "other" }'}. Tanpa kind, tipe ditebak
            dari path. Untuk beberapa group sekaligus: {'{ "minerva": [...], "eva": [...] }'}.
          </span>
        </label>
        <input
          type="file"
          accept=".json,application/json"
          className="file-input file-input-sm w-full"
          aria-label="Pilih file JSON"
          onChange={(e) => pickFile(e.target.files?.[0])}
        />
        {(parseError || run.error) && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            {parseError || run.error?.message}
          </div>
        )}
        <div className="modal-action mt-2">
          <button type="button" className="btn btn-ghost" onClick={close}>
            Batal
          </button>
          <button className="btn btn-primary" disabled={!text.trim() || run.isPending}>
            {run.isPending && <span className="loading loading-spinner loading-sm" />} Import
          </button>
        </div>
      </form>
    </Modal>
  )
}

function EnvRow({ env }: { env: Environment }) {
  const update = useUpdateEnvironment()
  const toast = useToast()
  const now = useNow()

  function toggleActive() {
    const next = !env.active
    if (!next && env.claims.length && !confirm(`${env.name} sedang dipakai @${env.claims.map((c) => c.username).join(', @')}. Tetap nonaktifkan? Claim-nya tidak dilepas.`)) return
    update.mutate(
      { name: env.name, active: next },
      { onSuccess: () => toast(`${env.name} ${next ? 'diaktifkan' : 'dinonaktifkan'}`, next ? 'success' : 'info') },
    )
  }

  return (
    <li
      className={`grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-2 px-5 py-3 transition-colors hover:bg-base-content/[0.025] md:grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_minmax(0,1fr)_auto] ${
        env.active ? '' : 'opacity-60'
      }`}
    >
      <div className="min-w-0">
        <Link to={`/env/${env.name}`} className="block truncate font-medium hover:underline" title={env.name}>
          {env.name}
        </Link>
        <Truncate text={`ns/${env.namespace}`} className="font-mono text-xs text-base-content/50" />
        <p className="mt-0.5 flex min-w-0 items-center gap-1.5 text-xs text-base-content/55 md:hidden">
          <span
            className={`size-1.5 shrink-0 rounded-full ${env.claims.length ? 'bg-error' : env.active ? 'bg-success' : 'bg-base-content/30'}`}
            aria-hidden
          />
          <span className="truncate">
            {env.claims.length
              ? env.claims.map((c) => `${c.wholeEnv ? '' : `${claimName(c)}: `}@${c.username}`).join(' · ')
              : env.active
                ? 'Kosong'
                : 'Nonaktif'}
          </span>
        </p>
      </div>

      <div className="order-last col-span-2 min-w-0 md:order-none md:col-span-1">
        <UrlField env={env} />
      </div>

      <div className="hidden min-w-0 md:block">
        {env.claims.length ? (
          <ul className="space-y-1.5">
            {env.claims.slice(0, 3).map((c) => (
              <li key={c.id} className="flex min-w-0 items-center gap-2">
                <Avatar username={c.username} size="sm" />
                <div className="min-w-0">
                  <Truncate text={`@${c.username}`} className="text-sm" />
                  <p className="truncate text-xs text-base-content/50">
                    {c.wholeEnv ? 'seluruh env' : claimName(c)} ·{' '}
                    {c.expiresAt ? `s/d ${clock(c.expiresAt)}` : 'tanpa batas'}
                    {c.expiresAt && new Date(c.expiresAt).getTime() < now ? ' (habis)' : ''}
                  </p>
                </div>
              </li>
            ))}
            {env.claims.length > 3 && <li className="text-xs text-base-content/50">+{env.claims.length - 3} lainnya</li>}
          </ul>
        ) : (
          <span className="flex items-center gap-1.5 text-sm text-base-content/55">
            <span className={`size-2 rounded-full ${env.active ? 'bg-success' : 'bg-base-content/30'}`} aria-hidden />
            {env.active ? 'Kosong' : 'Nonaktif'}
          </span>
        )}
      </div>

      <div className="flex w-16 justify-end">
        <input
          type="checkbox"
          className="toggle toggle-success toggle-sm"
          checked={env.active}
          disabled={update.isPending}
          onChange={toggleActive}
          aria-label={`${env.active ? 'Nonaktifkan' : 'Aktifkan'} ${env.name}`}
        />
      </div>
      {update.error && <p className="col-span-full text-sm text-error">{update.error.message}</p>}
    </li>
  )
}

/** The env's app URL, edited in place: Enter or leaving the field saves, Esc cancels. */
function UrlField({ env }: { env: Environment }) {
  const update = useUpdateEnvironment()
  const toast = useToast()
  const [draft, setDraft] = useState(env.url)
  const [editing, setEditing] = useState(false)

  function save() {
    setEditing(false)
    const v = draft.trim()
    if (v === env.url) return
    update.mutate(
      { name: env.name, url: v },
      {
        onSuccess: () => toast(v ? `URL ${env.name} disimpan` : `URL ${env.name} dihapus`),
        onError: () => setDraft(env.url),
      },
    )
  }

  return (
    <div className="relative min-w-0">
      <input
        className={`input input-sm h-9 w-full truncate border-transparent bg-transparent px-2.5 transition-colors hover:border-base-content/15 focus:border-base-content/25 focus:bg-base-100 ${
          draft ? '' : 'text-base-content/45'
        }`}
        value={draft}
        placeholder="Tambah URL…"
        title={draft || 'Klik untuk menambah URL aplikasi'}
        onFocus={() => setEditing(true)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
          if (e.key === 'Escape') {
            setDraft(env.url)
            setEditing(false)
            ;(e.target as HTMLInputElement).blur()
          }
        }}
        aria-label={`URL aplikasi ${env.name}`}
      />
      {update.isPending && !editing && <span className="loading loading-spinner loading-xs absolute top-2.5 right-2.5" />}
    </div>
  )
}

// ---------------------------------------------------------------- dialogs

function AddEnvironmentModal({ groupSlug, groups, onClose }: { groupSlug: string | null; groups: Group[]; onClose: () => void }) {
  const create = useCreateEnvironment()
  const toast = useToast()
  const [name, setName] = useState('')
  const [group, setGroup] = useState('')
  const [namespace, setNamespace] = useState('')
  const [url, setUrl] = useState('')
  const open = groupSlug !== null

  const [lastOpen, setLastOpen] = useState(false)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (open) {
      setName('')
      setGroup(groupSlug || groups[0]?.slug || '')
      setNamespace('')
      setUrl('')
      create.reset()
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate(
      { name, group, namespace: namespace || undefined, url: url || undefined },
      {
        onSuccess: (env) => {
          toast(`${env.name} ditambahkan ke ${env.groupName}`)
          onClose()
        },
      },
    )
  }

  return (
    <Modal open={open} onClose={onClose} title="Tambah environment" description="Langsung muncul di dashboard dan bisa dipakai pipeline.">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Nama" hint="Huruf kecil, angka, dan '-'">
            <input className="input w-full font-mono" required value={name} onChange={(e) => setName(e.target.value)} placeholder="dev-006" pattern="[a-z0-9][a-z0-9\-]*" autoFocus />
          </Field>
          <Field label="Group">
            <select className="select w-full" value={group} onChange={(e) => setGroup(e.target.value)}>
              {groups.map((g) => (
                <option key={g.slug} value={g.slug}>
                  {g.name}
                </option>
              ))}
            </select>
          </Field>
        </div>
        <Field label="Namespace Kubernetes" hint="Kosongkan kalau sama dengan nama">
          <input className="input w-full font-mono" value={namespace} onChange={(e) => setNamespace(e.target.value)} placeholder={name || 'dev-006'} />
        </Field>
        <Field label="URL aplikasi" hint="Opsional">
          <input className="input w-full" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
        </Field>
        {create.error && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            {create.error.message}
          </div>
        )}
        <div className="modal-action">
          <button type="button" className="btn btn-ghost h-11" onClick={onClose}>
            Batal
          </button>
          <button className="btn btn-primary h-11 px-6" disabled={create.isPending}>
            {create.isPending ? <span className="loading loading-spinner loading-sm" /> : <ServerIcon width={16} height={16} />}
            Tambah
          </button>
        </div>
      </form>
    </Modal>
  )
}

function GroupModal({ draft, onClose }: { draft: GroupDraft; onClose: () => void }) {
  const upsert = useUpsertGroup()
  const toast = useToast()
  const [slug, setSlug] = useState('')
  const [name, setName] = useState('')
  const [webhook, setWebhook] = useState('')
  const open = draft !== null

  const [lastOpen, setLastOpen] = useState(false)
  if (open !== lastOpen) {
    setLastOpen(open)
    if (draft) {
      setSlug(draft.slug)
      setName(draft.name)
      setWebhook('')
      upsert.reset()
    }
  }

  function submit(e: FormEvent) {
    e.preventDefault()
    upsert.mutate(
      { slug, name, teamsWebhookUrl: webhook || undefined },
      {
        onSuccess: () => {
          toast(draft?.isNew ? `Group ${name} dibuat` : `Group ${name} disimpan`)
          onClose()
        },
      },
    )
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={draft?.isNew ? 'Tambah group' : `Edit ${draft?.name ?? ''}`}
      description={draft?.isNew ? 'Satu group per project atau tim, misalnya Minerva atau EVA.' : undefined}
    >
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Slug" hint={draft?.isNew ? 'Huruf kecil, angka, dan \'-\'' : 'Tidak bisa diubah'}>
            <input
              className="input w-full font-mono"
              required
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="athena"
              pattern="[a-z0-9][a-z0-9\-]*"
              disabled={!draft?.isNew}
            />
          </Field>
          <Field label="Nama">
            <input className="input w-full" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Athena" />
          </Field>
        </div>
        <Field
          label="Webhook Teams (Workflows)"
          hint={draft?.isNew ? 'Opsional; tanpa ini notifikasi memakai webhook default' : 'Kosongkan untuk tidak mengubah webhook yang ada'}
        >
          <input className="input w-full" type="url" value={webhook} onChange={(e) => setWebhook(e.target.value)} placeholder="https://…" />
        </Field>
        {upsert.error && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            {upsert.error.message}
          </div>
        )}
        <div className="modal-action">
          <button type="button" className="btn btn-ghost h-11" onClick={onClose}>
            Batal
          </button>
          <button className="btn btn-primary h-11 px-6" disabled={upsert.isPending}>
            {upsert.isPending && <span className="loading loading-spinner loading-sm" />}
            Simpan
          </button>
        </div>
      </form>
    </Modal>
  )
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block min-w-0 space-y-1.5">
      <span className="text-sm font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-base-content/50">{hint}</span>}
    </label>
  )
}
