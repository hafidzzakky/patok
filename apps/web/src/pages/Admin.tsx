import { useState, type FormEvent } from 'react'
import { useCreateEnvironment, useEnvironments, useGroups, useUpdateEnvironment, useUpsertGroup } from '../api/queries'

export function Admin() {
  const groups = useGroups()
  const envs = useEnvironments(undefined, true)
  const update = useUpdateEnvironment()

  return (
    <div className="stack">
      <h1>Admin</h1>
      <div className="admin-forms">
        <NewEnvironmentForm groups={groups.data?.map((g) => ({ slug: g.slug, name: g.name })) ?? []} />
        <GroupForm />
      </div>

      <section className="section">
        <h2>Semua environment</h2>
        {update.error && <p className="error">{update.error.message}</p>}
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Nama</th>
                <th>Group</th>
                <th>Namespace</th>
                <th>URL</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {envs.data?.map((e) => (
                <tr key={e.name} className={e.active ? '' : 'dim'}>
                  <td className="mono">{e.name}</td>
                  <td>{e.groupName}</td>
                  <td className="mono">{e.namespace}</td>
                  <td>
                    <InlineEdit
                      value={e.url}
                      placeholder="https://dev-001.example.internal"
                      onSave={(url) => update.mutate({ name: e.name, url })}
                    />
                  </td>
                  <td>
                    <button
                      className="btn small"
                      disabled={update.isPending}
                      onClick={() => update.mutate({ name: e.name, active: !e.active })}
                    >
                      {e.active ? 'Nonaktifkan' : 'Aktifkan'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="section">
        <h2>Group & notifikasi Teams</h2>
        <ul className="plain">
          {groups.data?.map((g) => (
            <li key={g.slug}>
              <strong>{g.name}</strong> <span className="mono muted">({g.slug})</span> —{' '}
              {g.hasWebhook ? 'webhook Teams terpasang' : <span className="muted">pakai webhook default</span>}
            </li>
          ))}
        </ul>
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
    <form className="panel stack-sm" onSubmit={submit}>
      <h2>Tambah environment</h2>
      <label className="stack-sm">
        <span>Nama</span>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="dev-006" pattern="[a-z0-9][a-z0-9-]*" />
      </label>
      <label className="stack-sm">
        <span>Group</span>
        <select value={group} onChange={(e) => setGroup(e.target.value)}>
          {groups.map((g) => (
            <option key={g.slug} value={g.slug}>
              {g.name}
            </option>
          ))}
        </select>
      </label>
      <label className="stack-sm">
        <span>Namespace Kubernetes</span>
        <input value={namespace} onChange={(e) => setNamespace(e.target.value)} placeholder="sama dengan nama" />
      </label>
      <label className="stack-sm">
        <span>URL app</span>
        <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" />
      </label>
      {create.error && <p className="error small">{create.error.message}</p>}
      {create.isSuccess && <p className="ok small">Tersimpan.</p>}
      <button className="btn primary" disabled={create.isPending}>
        Tambah
      </button>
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
    <form className="panel stack-sm" onSubmit={submit}>
      <h2>Tambah / ubah group</h2>
      <p className="muted small">Isi slug yang sudah ada untuk mengganti nama atau webhook Teams-nya.</p>
      <label className="stack-sm">
        <span>Slug</span>
        <input required value={slug} onChange={(e) => setSlug(e.target.value)} placeholder="athena" pattern="[a-z0-9][a-z0-9-]*" />
      </label>
      <label className="stack-sm">
        <span>Nama</span>
        <input required value={name} onChange={(e) => setName(e.target.value)} placeholder="Athena" />
      </label>
      <label className="stack-sm">
        <span>Webhook Teams (Workflows)</span>
        <input value={webhook} onChange={(e) => setWebhook(e.target.value)} placeholder="https://…" type="url" />
      </label>
      {upsert.error && <p className="error small">{upsert.error.message}</p>}
      {upsert.isSuccess && <p className="ok small">Tersimpan.</p>}
      <button className="btn primary" disabled={upsert.isPending}>
        Simpan
      </button>
    </form>
  )
}

function InlineEdit({ value, placeholder, onSave }: { value: string; placeholder: string; onSave: (v: string) => void }) {
  const [draft, setDraft] = useState(value)
  return (
    <input
      className="inline"
      value={draft}
      placeholder={placeholder}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => draft !== value && onSave(draft)}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  )
}
