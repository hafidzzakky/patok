import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from 'react'
import { CheckIcon } from './icons'

type Tone = 'success' | 'info' | 'error'
interface Toast {
  id: number
  message: string
  tone: Tone
}

const ToastContext = createContext<(message: string, tone?: Tone) => void>(() => {})

/** Short confirmations after an action ("dev-003 di-claim sampai 21.00"), bottom right, gone after 3.5s. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const next = useRef(1)

  const show = useCallback((message: string, tone: Tone = 'success') => {
    const id = next.current++
    setToasts((t) => [...t.slice(-2), { id, message, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3500)
  }, [])

  return (
    <ToastContext.Provider value={show}>
      {children}
      <div className="toast toast-end toast-bottom z-50" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div
            key={t.id}
            className="toast-in flex max-w-sm items-center gap-3 rounded-box border border-base-300 bg-base-100 px-4 py-3 text-sm shadow-lg"
          >
            <span
              className={`grid size-5 shrink-0 place-items-center rounded-full ${
                t.tone === 'error' ? 'bg-error text-error-content' : t.tone === 'info' ? 'bg-base-300' : 'bg-success text-success-content'
              }`}
              aria-hidden
            >
              <CheckIcon width={12} height={12} strokeWidth={3} />
            </span>
            <span className="min-w-0">{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  )
}

export const useToast = () => useContext(ToastContext)
