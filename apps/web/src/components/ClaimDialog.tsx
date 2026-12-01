import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useClaim } from '../api/queries'
import type { Policy } from '../api/types'
import { formatDuration } from '../lib/time'
import { BranchIcon, ClockIcon, LockIcon } from './icons'

const PRESETS = [60, 120, 240, 480]

interface Props {
  envName: string | null
  policy: Policy
  onClose: () => void
}

export function ClaimDialog({ envName, policy, onClose }: Props) {
  const ref = useRef<HTMLDialogElement>(null)
  const claim = useClaim()
  const [minutes, setMinutes] = useState(policy.defaultClaimMinutes)
  const [branch, setBranch] = useState('')
  const [purpose, setPurpose] = useState('')

  useEffect(() => {
    const d = ref.current
    if (!d) return
    if (envName) {
      setMinutes(policy.defaultClaimMinutes)
      setBranch('')
      setPurpose('')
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

  const until = new Date(Date.now() + minutes * 60_000).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

  function submit(e: FormEvent) {
    e.preventDefault()
    if (!envName) return
    claim.mutate({ name: envName, durationMinutes: minutes, branch, purpose }, { onSuccess: onClose })
  }

  return (
    <dialog ref={ref} className="modal modal-bottom sm:modal-middle" onClose={onClose}>
      <form onSubmit={submit} className="modal-box space-y-5">
        <div className="flex items-center gap-3">
          <div className="grid size-11 place-items-center rounded-xl bg-primary/15 text-primary">
            <LockIcon />
          </div>
          <div>
            <h3 className="text-lg font-semibold">Claim {envName}</h3>
            <p className="text-sm text-base-content/60">Orang lain tidak bisa deploy ke env ini selama kamu pegang.</p>
          </div>
        </div>

        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <ClockIcon width={14} height={14} /> Durasi
          </legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {presets.map((m) => (
              <button
                type="button"
                key={m}
                className={`btn ${m === minutes ? 'btn-primary' : 'btn-soft'}`}
                onClick={() => setMinutes(m)}
              >
                {formatDuration(m)}
              </button>
            ))}
          </div>
          <p className="text-xs text-base-content/60">
            Sampai pukul <span className="font-semibold text-base-content">{until}</span>, lalu dilepas otomatis. Pengingat
            dikirim ke Teams 30 menit sebelumnya.
          </p>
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
          <legend className="fieldset-legend">Keperluan</legend>
          <input
            className="input w-full"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            placeholder="QA bareng tim payment"
          />
          <p className="text-xs text-base-content/60">Opsional, tapi membantu tim tahu kapan env akan kosong.</p>
        </fieldset>

        {claim.error && (
          <div role="alert" className="alert alert-error alert-soft text-sm">
            {claim.error.message}
          </div>
        )}

        <div className="modal-action">
          <button type="button" className="btn btn-ghost" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn btn-primary" disabled={claim.isPending}>
            {claim.isPending && <span className="loading loading-spinner loading-sm" />}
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
