import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useClaim, useServices } from '../api/queries'
import type { Environment, Policy, User } from '../api/types'
import { clock, formatDuration } from '../lib/time'
import { Avatar } from './Avatar'
import { AlertIcon, BranchIcon, ClockIcon, InfinityIcon, LockIcon, ServerIcon, UsersIcon } from './icons'
import { BranchCombobox, PeoplePicker } from './Pickers'
import { Segmented } from './Segmented'
import { serviceClaims, wholeClaim } from './status'
import { useToast } from './Toast'
import { Truncate } from './Truncate'

const PRESETS = [60, 120, 240, 480]
/** Sentinel for the "no time limit" choice. */
const INDEFINITE = -1

interface Props {
  env: Environment | null
  me: User
  policy: Policy
  onClose: () => void
}

type Scope = 'service' | 'env'

function Field({ icon, label, children, hint }: { icon?: ReactNode; label: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <fieldset className="fieldset gap-1.5">
      <legend className="fieldset-legend">
        {icon} {label}
      </legend>
      {children}
      {hint && <p className="text-xs text-base-content/60">{hint}</p>}
    </fieldset>
  )
}

export function ClaimDialog({ env, me, policy, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const claim = useClaim()
  const toast = useToast()
  const services = useServices(env?.group)
  const [serviceId, setServiceId] = useState(0)
  const [scope, setScope] = useState<Scope>('service')
  const [minutes, setMinutes] = useState(policy.defaultClaimMinutes)
  const [branch, setBranch] = useState('')
  const [purpose, setPurpose] = useState('')
  const [members, setMembers] = useState<string[]>([])

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (env) {
      setServiceId(0)
      setScope('service')
      setMinutes(policy.defaultClaimMinutes)
      setBranch('')
      setPurpose('')
      setMembers([])
      claim.reset()
      d.showModal()
    } else if (d.open) {
      d.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [env?.name])

  const taken = new Map(serviceClaims(env ?? ({ claims: [] } as unknown as Environment)).map((c) => [c.service?.id, c]))
  const busy = env ? serviceClaims(env) : []
  const blockedWhole = env ? !!wholeClaim(env) || busy.length > 0 : false
  const service = services.data?.find((s) => s.id === serviceId)
  // Without a service, the only possible scope is the whole env.
  const effectiveScope: Scope = !service ? 'env' : blockedWhole ? 'service' : scope

  const presets = Array.from(new Set([...PRESETS, policy.defaultClaimMinutes]))
    .filter((m) => m <= policy.maxClaimMinutes)
    .sort((a, b) => a - b)
  const options = policy.allowIndefinite ? [...presets, INDEFINITE] : presets
  const indefinite = minutes === INDEFINITE
  const until = new Date(Date.now() + minutes * 60_000).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
  const target = effectiveScope === 'env' ? env?.name : `${env?.name} · ${service?.name}`

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!env) return
    claim.mutate(
      {
        name: env.name,
        serviceId: serviceId || undefined,
        wholeEnv: effectiveScope === 'env',
        ...(indefinite ? { indefinite: true } : { durationMinutes: minutes }),
        branch,
        purpose,
        members,
      },
      {
        onSuccess: (c) => {
          toast(c.expiresAt ? `${target} di-claim sampai ${clock(c.expiresAt)}` : `${target} di-claim tanpa batas waktu`)
          onClose()
        },
      },
    )
  }

  return (
    <dialog ref={ref} className="modal modal-bottom sm:modal-middle" onClose={onClose}>
      <form onSubmit={submit} className="surface modal-box max-h-[92vh] space-y-4 overflow-y-auto sm:max-w-lg">
        <div className="min-w-0">
          <h3 className="truncate text-lg font-semibold" title={env?.name ?? ''}>
            Claim {env?.name}
          </h3>
          <p className="text-sm text-base-content/60">
            {effectiveScope === 'env'
              ? 'Seluruh env terkunci: orang lain tidak bisa deploy apa pun ke sini.'
              : `Hanya ${service?.name} yang terkunci; service lain di env ini tetap bisa dipakai orang lain.`}
          </p>
        </div>

        {busy.length > 0 && (
          <div className="rounded-field bg-info/10 px-3 py-2.5 text-sm">
            <p className="font-medium text-info">Service yang sedang dipakai di {env?.name}</p>
            <ul className="mt-1.5 space-y-1">
              {busy.map((c) => (
                <li key={c.id} className="flex min-w-0 items-center gap-2">
                  <Avatar username={c.username} size="xs" />
                  <Truncate text={`${c.service?.name} · @${c.username}`} className="text-base-content/75" />
                </li>
              ))}
            </ul>
          </div>
        )}

        <Field
          icon={<ServerIcon width={14} height={14} />}
          label="Service"
          hint={
            services.data?.length === 0
              ? 'Belum ada service terdaftar di group ini. Service otomatis terdaftar saat pertama kali di-deploy lewat pipeline, atau bisa ditambah admin.'
              : 'Project GitLab yang kamu kerjakan. Dipakai juga untuk mencari branch.'
          }
        >
          <select
            className="select w-full"
            value={serviceId}
            onChange={(e) => {
              setServiceId(Number(e.target.value))
              setBranch('')
            }}
          >
            <option value={0}>— Tanpa service (claim seluruh env) —</option>
            {services.data?.map((s) => {
              const holder = taken.get(s.id)
              return (
                <option key={s.id} value={s.id} disabled={!!holder}>
                  {s.name}
                  {holder ? ` — dipakai @${holder.username}` : ` — ${s.project}`}
                </option>
              )
            })}
          </select>
        </Field>

        {service && (
          <Field icon={<LockIcon width={14} height={14} />} label="Yang dikunci">
            <Segmented
              label="Yang dikunci"
              fill
              value={effectiveScope}
              onChange={(v) => setScope(v)}
              options={[
                { value: 'service', label: `Hanya ${service.name}` },
                { value: 'env', label: 'Seluruh env', title: blockedWhole ? 'Ada service lain yang sedang dipakai' : undefined },
              ]}
            />
            {blockedWhole && scope === 'env' && (
              <p className="text-xs text-warning">Seluruh env tidak bisa dikunci selama ada service lain yang dipakai.</p>
            )}
          </Field>
        )}

        <Field icon={<ClockIcon width={14} height={14} />} label="Durasi">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {options.map((m) => (
              <button
                type="button"
                key={m}
                aria-pressed={m === minutes}
                className={`btn ${m === INDEFINITE ? 'col-span-full' : ''} ${
                  m === minutes ? 'btn-neutral' : 'btn-outline border-base-300 font-normal hover:border-base-content/30 hover:bg-base-200 hover:text-base-content'
                }`}
                onClick={() => setMinutes(m)}
              >
                {m === INDEFINITE ? (
                  <>
                    <InfinityIcon width={18} height={18} /> Tanpa batas waktu
                  </>
                ) : (
                  formatDuration(m)
                )}
              </button>
            ))}
          </div>
          {indefinite ? (
            <div role="note" className="alert alert-warning alert-soft mt-1 items-start text-sm">
              <AlertIcon className="mt-0.5 shrink-0" />
              <div>
                <p className="font-medium">Tidak akan dilepas otomatis.</p>
                <p>
                  Lepas sendiri kalau sudah selesai; pengingat dikirim ke Teams setiap {policy.indefiniteReminderHours} jam.
                  Keperluan wajib diisi.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-base-content/60">
              Sampai pukul <span className="font-semibold text-base-content">{until}</span>, lalu dilepas otomatis.
            </p>
          )}
        </Field>

        <Field
          icon={<BranchIcon width={14} height={14} />}
          label="Branch"
          hint={service ? undefined : 'Pilih service di atas untuk mencari branch dari GitLab.'}
        >
          <BranchCombobox project={service?.project} value={branch} onChange={setBranch} />
        </Field>

        <Field label={<>Keperluan {indefinite && <span className="text-warning">*</span>}</>}>
          <input
            className="input w-full"
            required={indefinite}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder={indefinite ? 'Integrasi payment gateway, sprint 24' : 'QA bareng tim payment'}
          />
        </Field>

        <Field
          icon={<UsersIcon width={14} height={14} />}
          label="Anggota tim"
          hint="Mereka juga boleh deploy selama claim ini aktif."
        >
          <PeoplePicker value={members} onChange={setMembers} exclude={[me.username]} />
        </Field>

        {claim.error && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            {claim.error.message}
          </div>
        )}

        <div className="modal-action mt-2">
          <button type="button" className="btn btn-ghost h-11" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary h-11 px-6 text-[15px]" disabled={claim.isPending}>
            {claim.isPending ? <span className="loading loading-spinner loading-sm" /> : <LockIcon width={17} height={17} className="btn-nudge" />}
            {effectiveScope === 'env' ? 'Claim seluruh env' : `Claim ${service?.name}`}
          </button>
        </div>
      </form>
      <form method="dialog" className="modal-backdrop">
        <button aria-label="Tutup">tutup</button>
      </form>
    </dialog>
  )
}
