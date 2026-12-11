import { useJoinQueue, useLeaveQueue } from '../api/queries'
import type { Environment, User } from '../api/types'
import { ClockIcon } from './icons'
import { useToast } from './Toast'

/** The viewer's open queue entry for a lane (frontend or backend) or the whole env. */
export function myEntry(env: Environment, me: User, lane?: 'fe' | 'be') {
  return (env.queue ?? []).find(
    (q) =>
      q.username.toLowerCase() === me.username.toLowerCase() &&
      (lane === 'fe' ? q.fe : lane === 'be' ? q.be : q.wholeEnv),
  )
}

/**
 * "Antre" for something someone else holds; once queued it shows your place and cancels on click.
 * When it frees up, the first in line is told in Teams.
 */
export function QueueButton({
  env,
  me,
  lane,
  label,
  className = '',
}: {
  env: Environment
  me: User
  /** Wait for the env's frontend or backend (each held by one person); none = the whole env. */
  lane?: 'fe' | 'be'
  label: string
  className?: string
}) {
  const join = useJoinQueue()
  const leave = useLeaveQueue()
  const toast = useToast()
  const entry = myEntry(env, me, lane)
  const busy = join.isPending || leave.isPending
  return (
    <button
      type="button"
      className={className}
      disabled={busy}
      title={entry ? 'Klik untuk keluar dari antrean' : 'Kamu dikabari di Teams saat kosong'}
      onClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        if (entry) {
          leave.mutate({ id: entry.id }, { onSuccess: () => toast(`Keluar dari antrean ${label}`, 'info') })
        } else {
          join.mutate(
            lane ? { name: env.name, lane } : { name: env.name, wholeEnv: true },
            {
              onSuccess: (q) => toast(`Kamu antrean #${q.position} untuk ${label}. Dikabari di Teams saat kosong.`),
              onError: (err) => toast(err.message, 'error'),
            },
          )
        }
      }}
    >
      {busy ? <span className="loading loading-spinner loading-xs" /> : <ClockIcon width={14} height={14} />}
      {entry ? `Antre #${entry.position} · batal` : 'Antre'}
    </button>
  )
}
