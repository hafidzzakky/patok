import { NavLink, Outlet } from 'react-router-dom'
import { useLogout } from '../api/queries'
import type { User } from '../api/types'
import { Avatar } from './Avatar'
import { PatokIcon } from './icons'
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
              <ul tabIndex={0} className="menu dropdown-content z-40 mt-2 w-56 surface p-2">
                <li className="menu-title min-w-0">
                  <span className="truncate" title={user.name || user.username}>
                    {user.name || user.username}
                    {user.isAdmin && <span className="ml-1 font-normal text-base-content/50">· admin</span>}
                  </span>
                </li>
                {user.isAdmin && (
                  <li className="sm:hidden">
                    <NavLink to="/admin">Admin</NavLink>
                  </li>
                )}
                <li>
                  <button onClick={() => logout.mutate()}>Keluar</button>
                </li>
              </ul>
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
