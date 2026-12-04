import { useState } from 'react'
import { usePeople } from '../api/queries'

const SIZES = { xs: 'size-5 text-[9px]', sm: 'size-6 text-[11px]', md: 'size-8 text-xs', lg: 'size-10 text-sm' } as const

/**
 * A person's GitLab avatar (looked up by username from the people Patok knows), falling back to
 * quiet initials when there is none or the image fails to load.
 */
export function Avatar({
  username,
  src,
  size = 'md',
  ring,
}: {
  username: string
  src?: string
  size?: keyof typeof SIZES
  /** Optional status color (a bg-* class) drawn as an outer ring. */
  ring?: string
}) {
  const people = usePeople()
  const [broken, setBroken] = useState(false)
  const dim = SIZES[size]
  const url = src || people.data?.get(username.toLowerCase())?.avatarUrl

  if (ring) {
    return (
      <span className={`grid shrink-0 place-items-center rounded-full p-[2px] ${ring}`}>
        <span className="grid rounded-full bg-base-100 p-[1.5px]">
          <Avatar username={username} src={src} size={size} />
        </span>
      </span>
    )
  }
  if (url && !broken) {
    return (
      <img
        src={url}
        alt=""
        loading="lazy"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
        className={`${dim} shrink-0 rounded-full bg-base-200 object-cover ring-1 ring-base-300`}
      />
    )
  }
  const initials = username.replace(/[^a-zA-Z0-9]/g, '').slice(0, 2).toUpperCase() || '?'
  return (
    <span
      aria-hidden
      className={`${dim} grid shrink-0 place-items-center rounded-full bg-base-200 font-semibold text-base-content/70 ring-1 ring-base-300`}
    >
      {initials}
    </span>
  )
}
