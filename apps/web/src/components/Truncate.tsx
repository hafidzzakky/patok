import type { ElementType, ReactNode } from 'react'

interface Props {
  /** Full text; shown as a tooltip so nothing is lost when it is cut. */
  text: string
  /** Optional rendering of the text (e.g. with a leading "@"); defaults to `text`. */
  children?: ReactNode
  lines?: 1 | 2
  className?: string
  as?: ElementType
}

/**
 * Cuts long values (branch names, purposes, usernames, project paths) with an ellipsis instead of
 * letting them wrap or push the layout. Its flex parent needs `min-w-0` for this to work.
 */
export function Truncate({ text, children, lines = 1, className = '', as: Tag = 'span' }: Props) {
  return (
    <Tag className={`min-w-0 ${lines === 1 ? 'block truncate' : 'line-clamp-2 break-words'} ${className}`} title={text}>
      {children ?? text}
    </Tag>
  )
}
