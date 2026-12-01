import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useClaim } from '../api/queries'
import type { Policy } from '../api/types'
import { clock, formatDuration, parseUsernames } from '../lib/time'
import { useToast } from './Toast'
import { AlertIcon, BranchIcon, ClockIcon, InfinityIcon, LockIcon, UsersIcon } from './icons'

const PRESETS = [60, 120, 240, 480]
/** Sentinel for the "no time limit" choice. */
const INDEFINITE = -1

interface Props {
  envName: string | null
  policy: Policy
  onClose: () => void
}

export function ClaimDialog({ envName, policy, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const claim = useClaim()
  const toast = useToast()
  const [minutes, setMinutes] = useState(policy.defaultClaimMinutes)
  const [branch, setBranch] = useState('')
  const [purpose, setPurpose] = useState('')
  const [members, setMembers] = useState('')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (envName) {
      setMinutes(policy.defaultClaimMinutes)
      setBranch('')
      setPurpose('')
      setMembers('')
      claim.reset()
      d.showModal()
    } else if (d.open) {
      d.close()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [envName])

  const presets = Array.from(new Set([...PRESETS, policy.defaultClaimMinutes]))
    .filter((m) => m <= policy.maxClaimMinutes)
    .sort((a, b) => a - b)
  const options = policy.allowIndefinite ? [...presets, INDEFINITE] : presets
  const indefinite = minutes === INDEFINITE

  const until = new Date(Date.now() + minutes * 60_000).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!envName) return
    claim.mutate(
      {
        name: envName,
        ...(indefinite ? { indefinite: true } : { durationMinutes: minutes }),
        branch,
        purpose,
        members: parseUsernames(members),
      },
      {
        onSuccess: (c) => {
          toast(c.expiresAt ? `${envName} di-claim sampai ${clock(c.expiresAt)}` : `${envName} di-claim tanpa batas waktu`)
          onClose()
        },
      },
    )
  }

  return (
    <dialog ref={ref} className="modal modal-bottom sm:modal-middle" onClose={onClose}>
      <form onSubmit={submit} className="surface modal-box space-y-5">
        <div className="min-w-0">
          <h3 className="truncate text-lg font-semibold" title={envName ?? ''}>
            Claim {envName}
          </h3>
          <p className="text-sm text-base-content/60">Orang lain tidak bisa deploy ke env ini selama kamu pegang.</p>
        </div>

        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <ClockIcon width={14} height={14} /> Durasi
          </legend>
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
                <p className="font-medium">Env tidak akan dilepas otomatis.</p>
                <p>
                  Cocok untuk tim yang sedang intens di env ini. Lepas sendiri kalau sudah selesai; pengingat dikirim ke Teams
                  setiap {policy.indefiniteReminderHours} jam. Keperluan wajib diisi.
                </p>
              </div>
            </div>
          ) : (
            <p className="text-xs text-base-content/60">
              Sampai pukul <span className="font-semibold text-base-content">{until}</span>, lalu dilepas otomatis. Pengingat
              dikirim ke Teams 30 menit sebelumnya.
            </p>
          )}
        </fieldset>

        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <BranchIcon width={14} height={14} /> Branch
          </legend>
          <input
            className="input w-full font-mono"
            value={branch}
            onChange={(e) => setBranch(e.target.value)}
            placeholder="feat/payment-retry"
          />
        </fieldset>

        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            Keperluan {indefinite && <span className="text-warning">*</span>}
          </legend>
          <input
            className="input w-full"
            required={indefinite}
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder={indefinite ? 'Integrasi payment gateway, sprint 24' : 'QA bareng tim payment'}
          />
          <p className="text-xs text-base-content/60">
            {indefinite ? 'Wajib, supaya tim lain tahu kenapa env ditahan.' : 'Opsional, tapi membantu tim tahu kapan env akan kosong.'}
          </p>
        </fieldset>

        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <UsersIcon width={14} height={14} /> Anggota tim
          </legend>
          <input
            className="input w-full"
            value={members}
            onChange={(e) => setMembers(e.target.value)}
            placeholder="budi, citra"
          />
          <p className="text-xs text-base-content/60">
            Username GitLab yang juga boleh deploy ke env ini selama kamu pegang. Pisahkan dengan koma.
          </p>
        </fieldset>

        {claim.error && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            {claim.error.message}
          </div>
        )}

        <div className="modal-action">
          <button type="button" className="btn btn-ghost h-11" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary h-11 px-6 text-[15px]" disabled={claim.isPending}>
            {claim.isPending ? <span className="loading loading-spinner loading-sm" /> : <LockIcon width={17} height={17} className="btn-nudge" />}
            Claim sekarang
          </button>
        </div>
      </form>
      <form method="dialog" className="modal-backdrop">
        <button aria-label="Tutup">tutup</button>
      </form>
    </dialog>
  )
}
