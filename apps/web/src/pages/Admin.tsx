import { useState, type FormEvent } from 'react'
import { useCreateEnvironment, useEnvironments, useGroups, useUpdateEnvironment, useUpsertGroup } from '../api/queries'
import { PlusIcon, ServerIcon } from '../components/icons'

export function Admin() {
  const groups = useGroups()
  const envs = useEnvironments(undefined, true)
  const update = useUpdateEnvironment()

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-[28px]">Admin</h1>
        <p className="mt-1 text-base-content/60">Kelola environment, group, dan notifikasi Teams. Tidak perlu deploy ulang.</p>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <NewEnvironmentForm groups={groups.data?.map((g) => ({ slug: g.slug, name: g.name })) ?? []} />
        <GroupForm />
      </div>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 text-lg font-semibold">
          <ServerIcon /> Semua environment
        </h2>
        {update.error && (
          <div role="alert" className="alert alert-error alert-soft">
            {update.error.message}
          </div>
        )}
        <div className="overflow-x-auto rounded-box border border-base-300 bg-base-100">
          <table className="table">
            <thead>
              <tr>
                <th>Nama</th>
                <th>Group</th>
                <th>Namespace</th>
                <th className="min-w-64">URL</th>
                <th>Aktif</th>
              </tr>
            </thead>
            <tbody>
              {envs.data?.map((e) => (
                <tr key={e.name} className={e.active ? '' : 'opacity-50'}>
                  <td className="max-w-48 truncate font-mono text-sm font-medium" title={e.name}>{e.name}</td>
                  <td>
                    <span className="text-base-content/80">{e.groupName}</span>
                  </td>
                  <td className="max-w-48 truncate font-mono text-xs" title={e.namespace}>{e.namespace}</td>
                  <td>
                    <InlineEdit
                      value={e.url}
                      placeholder="belum diisi — klik untuk menambah URL"
                      onSave={(url) => update.mutate({ name: e.name, url })}
                    />
                  </td>
                  <td>
                    <input
                      type="checkbox"
                      className="toggle toggle-success toggle-sm"
                      checked={e.active}
                      disabled={update.isPending}
                      onChange={() => update.mutate({ name: e.name, active: !e.active })}
                      aria-label={`${e.active ? 'Nonaktifkan' : 'Aktifkan'} ${e.name}`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="text-lg font-semibold">Group & notifikasi Teams</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {groups.data?.map((g) => (
            <div key={g.slug} className="flex items-center justify-between gap-3 rounded-box border border-base-300 bg-base-100 p-4">
              <div className="min-w-0">
                <p className="truncate font-semibold" title={g.name}>{g.name}</p>
                <p className="truncate font-mono text-xs text-base-content/50">{g.slug}</p>
              </div>
              {g.hasWebhook ? (
                <span className="flex shrink-0 items-center gap-1.5 text-[13px] text-success"><span className="size-2 rounded-full bg-success" />Webhook sendiri</span>
              ) : (
                <span className="shrink-0 text-[13px] text-base-content/50">Webhook default</span>
              )}
            </div>
          ))}
        </div>
      </section>
    </div>
  )
}

function NewEnvironmentForm({ groups }: { groups: { slug: string; name: string }[] }) {
  const create = useCreateEnvironment()
  const [name, setName] = useState('')
  const [group, setGroup] = useState('')
  const [namespace, setNamespace] = useState('')
  const [url, setUrl] = useState('')

  function submit(e: FormEvent) {
    e.preventDefault()
    create.mutate(
      { name, group: group || groups[0]?.slug, namespace: namespace || undefined, url: url || undefined },
      {
        onSuccess: () => {
          setName('')
          setNamespace('')
          setUrl('')
        },
      },
    )
  }

  return (
    <form className="card border border-base-300 bg-base-100" onSubmit={submit}>
      <div className="card-body">
        <h2 className="card-title text-base">Tambah environment</h2>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <fieldset className="fieldset">
            <legend className="fieldset-legend">Nama</legend>
            <input className="input w-full font-mono" required value={name} onChange={(e) => setName(e.target.value)} placeholder="dev-006" pattern="[a-z0-9][a-z0-9-]*" />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">Group</legend>
            <select className="select w-full" value={group} onChange={(e) => setGroup(e.target.value)}>
              {groups.map((g) => (
                <option key={g.slug} value={g.slug}>
                  {g.name}
                </option>
              ))}
            </select>
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">Namespace Kubernetes</legend>
            <input className="input w-full font-mono" value={namespace} onChange={(e) => setNamespace(e.target.value)} placeholder="sama dengan nama" />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">URL app</legend>
            <input className="input w-full" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
          </fieldset>
        </div>
        {create.error && <div role="alert" className="alert alert-error alert-soft text-sm">{create.error.message}</div>}
        {create.isSuccess && <div role="status" className="alert alert-success alert-soft text-sm">Environment ditambahkan.</div>}
        <div className="card-actions justify-end">
          <button className="btn btn-primary" disabled={create.isPending}>
            {create.isPending ? <span className="loading loading-spinner loading-sm" /> : <PlusIcon width={16} height={16} />}
            Tambah
          </button>
        </div>
      </div>
    </form>
  )
}

function GroupForm() {
  const upsert = useUpsertGroup()
  const [slug, setSlug] = useState('')
  const [name, setName] = useState('')
  const [webhook, setWebhook] = useState('')

  function submit(e: FormEvent) {
    e.preventDefault()
    upsert.mutate(
      { slug, name, teamsWebhookUrl: webhook || undefined },
      {
        onSuccess: () => {
          setSlug('')
          setName('')
          setWebhook('')
        },
      },
    )
  }

  return (
    <form className="card border border-base-300 bg-base-100" onSubmit={submit}>
      <div className="card-body">
        <h2 className="card-title text-base">Tambah / ubah group</h2>
        <p className="text-sm text-base-content/60">Isi slug yang sudah ada untuk mengganti nama atau webhook Teams-nya.</p>
        <div className="grid gap-x-4 sm:grid-cols-2">
          <fieldset className="fieldset">
            <legend className="fieldset-legend">Slug</legend>
            <input className="input w-full font-mono" required value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="athena" pattern="[a-z0-9][a-z0-9-]*" />
          </fieldset>
          <fieldset className="fieldset">
            <legend className="fieldset-legend">Nama</legend>
            <input className="input w-full" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Athena" />
          </fieldset>
        </div>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">Webhook Teams (Workflows)</legend>
          <input className="input w-full" value={webhook} onChange={(e) => setWebhook(e.target.value)} placeholder="https://…" type="url" />
        </fieldset>
        {upsert.error && <div role="alert" className="alert alert-error alert-soft text-sm">{upsert.error.message}</div>}
        {upsert.isSuccess && <div role="status" className="alert alert-success alert-soft text-sm">Group disimpan.</div>}
        <div className="card-actions justify-end">
          <button className="btn btn-primary" disabled={upsert.isPending}>
            {upsert.isPending && <span className="loading loading-spinner loading-sm" />}
            Simpan
          </button>
        </div>
      </div>
    </form>
  )
}

function InlineEdit({ value, placeholder, onSave }: { value: string; placeholder: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  return (
    <input
      className="input input-sm input-ghost w-full"
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onSave(draft)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}
