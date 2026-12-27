import { X } from 'lucide-react'
import { createContext, type ReactNode, type RefObject, type TouchEvent, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '@/lib/cx'
import { openLayer } from '@/lib/navigation'
import { IconButton } from './Button'

export function Dialog({ open, onClose, label, side, className, children }: {
  open: boolean
  onClose: () => void
  label: string
  side?: 'center' | 'right' | 'top'
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const swipe = useSwipeDown(ref, onClose, side !== 'top')
  const { attachHost } = useContext(ToastContext)
  const centered = !side || side === 'center'
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const opener = document.activeElement
    if (!dialog.open) dialog.showModal()
    const detachHost = attachHost(dialog)
    return () => {
      detachHost()
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [open, attachHost])
  const latestClose = useRef(onClose)
  useEffect(() => {
    latestClose.current = onClose
  })
  useEffect(() => (open ? openLayer(() => latestClose.current()) : undefined), [open])
  if (!open) return null
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
      {...swipe}
      className={cx(
        'text-ink border-line bg-surface fixed m-0 max-w-none border p-0 shadow-2xl shadow-black/40 backdrop:bg-black/50',
        side === 'right'
          ? 'animate-slide-in top-0 right-0 left-auto h-full max-h-none w-[420px] rounded-none border-y-0 border-r-0 pr-[env(safe-area-inset-right)]'
          : 'animate-rise left-1/2 -translate-x-1/2 rounded-2xl',
        side === 'top' && 'top-[12vh] max-h-none',
        centered && 'top-1/2 max-h-[90%] -translate-y-1/2 overflow-y-auto',
        className,
        side === 'top'
          ? 'compact:bg-canvas compact:inset-0 compact:h-full compact:w-full! compact:translate-none compact:rounded-none compact:border-0 compact:pt-[env(safe-area-inset-top)] compact:pr-[env(safe-area-inset-right)] compact:pb-[env(safe-area-inset-bottom)] compact:pl-[env(safe-area-inset-left)]'
          : 'max-md:animate-sheet max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:w-full! max-md:translate-none max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-t max-md:border-b-0 max-md:pr-0',
        side === 'right' && 'max-md:bg-canvas max-md:h-[calc(100%-env(safe-area-inset-top)-0.75rem)]',
        centered && 'max-md:pb-[env(safe-area-inset-bottom)]',
      )}
    >
      {side !== 'top' && (
        <span aria-hidden className="absolute top-1.5 left-1/2 h-1 w-9 -translate-x-1/2 rounded-full bg-neutral-600 md:hidden" />
      )}
      {children}
    </dialog>
  )
}

export const markAsInitialFocus = (element: HTMLElement | null) => element?.setAttribute('autofocus', '')

const HANDLE_HEIGHT = 72
const CLOSE_DISTANCE = 90

function useSwipeDown(ref: RefObject<HTMLDialogElement | null>, onClose: () => void, enabled: boolean) {
  const start = useRef<number | null>(null)
  if (!enabled) return {}
  const distance = (event: TouchEvent) => Math.max(0, event.changedTouches[0]!.clientY - (start.current ?? Infinity))
  const settle = () => {
    start.current = null
    if (ref.current) ref.current.style.translate = ''
  }
  return {
    onTouchStart: (event: TouchEvent<HTMLDialogElement>) => {
      const { clientY } = event.touches[0]!
      const onHandle = clientY - event.currentTarget.getBoundingClientRect().top < HANDLE_HEIGHT
      start.current = onHandle && matchMedia('(max-width: 767.98px)').matches ? clientY : null
    },
    onTouchMove: (event: TouchEvent) => {
      if (start.current !== null && ref.current) ref.current.style.translate = `0 ${distance(event)}px`
    },
    onTouchEnd: (event: TouchEvent) => {
      if (distance(event) > CLOSE_DISTANCE) onClose()
      else settle()
    },
    onTouchCancel: settle,
  }
}

export function DialogHeader({ title, onClose, children }: { title: ReactNode; onClose: () => void; children?: ReactNode }) {
  return (
    <header className="border-line flex h-12 shrink-0 items-center gap-2 border-b px-4 max-md:h-14 max-md:pr-2">
      <h2 ref={markAsInitialFocus} tabIndex={-1} className="min-w-0 flex-1 truncate text-sm font-semibold outline-none">
        {title}
      </h2>
      {children}
      <IconButton label="Schließen" onClick={onClose}>
        <X />
      </IconButton>
    </header>
  )
}

interface Toast {
  id: number
  text: string
  tone: 'info' | 'error'
  action?: { label: string; run: () => void }
}

type ShowToast = (toast: Omit<Toast, 'id'>) => void

interface ToastApi {
  show: ShowToast
  attachHost: (host: HTMLElement) => () => void
}

const ToastContext = createContext<ToastApi>({ show: () => undefined, attachHost: () => () => undefined })
export const useToast = () => useContext(ToastContext).show

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const [hosts, setHosts] = useState<HTMLElement[]>([])
  const nextId = useRef(0)
  const dismiss = useCallback((id: number) => setToasts((list) => list.filter((toast) => toast.id !== id)), [])
  const show = useCallback<ShowToast>(
    (toast) => {
      const id = nextId.current++
      setToasts((list) => [...list.slice(-2), { ...toast, id }])
      setTimeout(() => dismiss(id), toast.tone === 'error' ? 8000 : 5000)
    },
    [dismiss],
  )
  const attachHost = useCallback((host: HTMLElement) => {
    setHosts((list) => [...list, host])
    return () => setHosts((list) => list.filter((candidate) => candidate !== host))
  }, [])
  const api = useMemo(() => ({ show, attachHost }), [show, attachHost])
  return (
    <ToastContext value={api}>
      {children}
      {createPortal(
      <div aria-live="polite" className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-80 flex-col gap-2 touch:max-md:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] touch:max-md:left-4 touch:max-md:w-auto">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            role={toast.tone === 'error' ? 'alert' : 'status'}
            className="border-line bg-raised animate-rise pointer-events-auto flex items-center gap-3 rounded-xl border px-3 py-2 shadow-2xl shadow-black/40"
          >
            <span className={cx('size-1.5 shrink-0 rounded-full', toast.tone === 'error' ? 'bg-bad' : 'bg-good')} />
            <span className="min-w-0 flex-1">{toast.text}</span>
            {toast.action && (
              <button
                type="button"
                className="text-accent touch:min-h-11 font-medium"
                onClick={() => {
                  toast.action?.run()
                  dismiss(toast.id)
                }}
              >
                {toast.action.label}
              </button>
            )}
            <IconButton label="Hinweis schließen" onClick={() => dismiss(toast.id)}>
              <X />
            </IconButton>
          </div>
        ))}
      </div>,
        hosts.at(-1) ?? document.body,
      )}
    </ToastContext>
  )
}
