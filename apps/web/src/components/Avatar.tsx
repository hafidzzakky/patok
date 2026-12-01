/** Quiet initials avatar; one neutral style so people, not colors, carry the meaning. */
export function Avatar({
  username,
  src,
  size = 'md',
  ring,
}: {
  username: string
  src?: string
  size?: 'sm' | 'md'
  /** Optional status color (a bg-* class) drawn as an outer ring. */
  ring?: string
}) {
  const dim = size === 'sm' ? 'size-6 text-[11px]' : 'size-8 text-xs'
  if (ring) {
    return (
      <span className={`grid shrink-0 place-items-center rounded-full p-[2px] ${ring}`}>
        <span className="grid rounded-full bg-base-100 p-[1.5px]">
          <Avatar username={username} src={src} size={size} />
        </span>
      </span>
    )
  }
  if (src) {
    return <img src={src} alt="" className={`${dim} shrink-0 rounded-full object-cover`} />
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
