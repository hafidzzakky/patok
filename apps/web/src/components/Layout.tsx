import { NavLink, Outlet } from 'react-router-dom'
import { useLogout } from '../api/queries'
import type { User } from '../api/types'
import { Avatar } from './Avatar'
import { LogoutIcon, PatokIcon } from './icons'
import { Truncate } from './Truncate'
import { ThemeMenu } from './ThemeMenu'

// Current page: the word darkens and gets a 2px bar under it; no pill.
const navLink = ({ isActive }: { isActive: boolean }) =>
  `relative flex h-14 items-center text-sm transition-colors ${
    isActive
      ? 'font-medium text-base-content after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-base-content'
      : 'text-base-content/60 hover:text-base-content'
  }`

export function Layout({ user }: { user: User }) {
  const logout = useLogout()

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-base-content/8 bg-base-100/70 backdrop-blur-md backdrop-saturate-150">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-6 px-4 sm:px-6">
          <NavLink to="/" className="flex shrink-0 items-center gap-2 font-semibold tracking-tight">
            <PatokIcon width={20} height={20} className="text-primary" />
            Patok
          </NavLink>
          <nav className="hidden items-center gap-6 sm:flex" aria-label="Utama">
            <NavLink to="/" end className={navLink}>
              Dashboard
            </NavLink>
            {user.isAdmin && (
              <NavLink to="/admin" className={navLink}>
                Admin
              </NavLink>
            )}
          </nav>

          <div className="ml-auto flex items-center gap-1">
            <ThemeMenu />
            <div className="dropdown dropdown-end">
              <div tabIndex={0} role="button" className="btn btn-ghost h-10 min-h-10 gap-2 px-2" aria-label="Akun">
                <Avatar username={user.username} src={user.avatarUrl} size="sm" />
                <span className="hidden max-w-40 truncate text-sm font-medium sm:inline">@{user.username}</span>
              </div>
              {/* Width is capped to the screen and every line is cut with an ellipsis, so long GitLab
                  names never push the popup (or the page) wider. */}
              <div tabIndex={0} className="dropdown-content surface z-40 mt-2 w-64 max-w-[calc(100vw-2rem)] p-2">
                <div className="flex min-w-0 items-center gap-3 px-2 py-2">
                  <Avatar username={user.username} src={user.avatarUrl} />
                  <div className="min-w-0 flex-1">
                    <Truncate text={user.name || user.username} className="text-sm font-medium" />
                    <Truncate
                      text={`@${user.username}${user.isAdmin ? ' · admin' : ''}`}
                      className="text-xs text-base-content/55"
                    />
                  </div>
                </div>
                <div className="mx-2 my-1 h-px bg-base-content/8" aria-hidden />
                <ul className="menu w-full p-0">
                  {user.isAdmin && (
                    <li className="sm:hidden">
                      <NavLink to="/admin">Admin</NavLink>
                    </li>
                  )}
                  <li>
                    <button type="button" className="text-error" disabled={logout.isPending} onClick={() => logout.mutate()}>
                      {logout.isPending ? <span className="loading loading-spinner loading-xs" /> : <LogoutIcon width={16} height={16} />}
                      Keluar
                    </button>
                  </li>
                </ul>
              </div>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-10">
        <Outlet />
      </main>
    </div>
  )
}
