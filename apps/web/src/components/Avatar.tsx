/** Initials avatar whose tint is derived from the username, so each person is recognisable at a glance. */
const TINTS = ['bg-primary/15 text-primary', 'bg-secondary/15 text-secondary', 'bg-base-300 text-base-content/80', 'bg-info/15 text-info']

export function Avatar({ username, src, size = 'md' }: { username: string; src?: string; size?: 'sm' | 'md' }) {
  const dim = size === 'sm' ? 'w-7 text-xs' : 'w-9 text-sm'
  if (src) {
    return (
      <div className="avatar">
        <div className={`${dim} rounded-full`}>
          <img src={src} alt="" />
        </div>
      </div>
    )
  }
  let h = 0
  for (const ch of username) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const initials = username.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '?'
  return (
    <div className="avatar avatar-placeholder">
      <div className={`${dim} rounded-full font-semibold ${TINTS[h % TINTS.length]}`}>
        <span>{initials}</span>
      </div>
    </div>
  )
}
