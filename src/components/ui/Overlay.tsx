import { X } from 'lucide-react'
import { animate, AnimatePresence, motion, useMotionValue } from 'motion/react'
import { createContext, type ReactNode, type TouchEvent, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { cx } from '@/lib/cx'
import { useMedia } from '@/lib/media'
import { openLayer } from '@/lib/navigation'
import { IconButton } from './Button'
import { SPRING, Tick } from './Motion'

const SETTLED = { x: 0, y: 0, scale: 1, opacity: 1 }
const SLIDE = { ...SPRING, bounce: 0 }
const LEAVE = { duration: 0.2, ease: [0.4, 0, 1, 1] } as const
const BACKDROP = { opacity: 0 }

const openers = new WeakMap<Element, Element | null>()

export function openerBehind(element: Element | null): Element | null {
  const dialog = element?.closest('dialog')
  return dialog ? openerBehind(openers.get(dialog) ?? null) : element
}

export function Dialog({ open, onClose, label, side = 'center', className, children }: {
  open: boolean
  onClose: () => void
  label: string
  side?: 'center' | 'right' | 'top'
  className?: string
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const { attachHost } = useContext(ToastContext)
  const isSheet = useMedia('(max-width: 767.98px)') && side !== 'top'
  const { y, ...swipe } = useSwipeDown(onClose, isSheet)
  useEffect(() => {
    const dialog = ref.current
    if (!open || !dialog) return
    const opener = document.activeElement
    openers.set(dialog, opener)
    dialog.removeAttribute('open')
    dialog.showModal()
    const detachHost = attachHost(dialog)
    return () => {
      detachHost()
      dialog.close()
      dialog.setAttribute('open', '')
      if (opener instanceof HTMLElement) opener.focus()
    }
  }, [open, attachHost])
  const latestClose = useRef(onClose)
  useEffect(() => {
    latestClose.current = onClose
  })
  useEffect(() => (open ? openLayer(() => latestClose.current()) : undefined), [open])
  const hidden = isSheet
    ? { ...SETTLED, y: '100%' }
    : side === 'right'
      ? { ...SETTLED, x: '100%' }
      : { ...SETTLED, y: -12, scale: 0.97, opacity: 0 }
  return (
    <AnimatePresence>
      {open && (
        <dialog
          key="dialog"
          ref={ref}
          aria-label={label}
          onCancel={(event) => {
            event.preventDefault()
            onClose()
          }}
          {...swipe}
          className="text-ink fixed inset-0 z-50 m-0 h-full max-h-none w-full max-w-none overflow-clip bg-transparent p-0 backdrop:bg-transparent"
        >
          <motion.div
            aria-hidden
            className="absolute inset-0 bg-black/50"
            initial={BACKDROP}
            animate={{ opacity: 1 }}
            exit={{ ...BACKDROP, transition: LEAVE }}
            onMouseDown={onClose}
          />
          <motion.div
            data-sheet
            style={{ y }}
            initial={hidden}
            animate={SETTLED}
            exit={{ ...hidden, transition: LEAVE }}
            transition={SLIDE}
            className={cx(
              'border-line bg-surface absolute border shadow-2xl shadow-black/40',
              side === 'right'
                ? 'top-0 right-0 h-full w-[420px] border-y-0 border-r-0 pr-[env(safe-area-inset-right)]'
                : 'left-1/2 -translate-x-1/2 rounded-2xl',
              side === 'top' && 'top-[12vh]',
              side === 'center' && 'top-1/2 max-h-[90%] -translate-y-1/2 overflow-y-auto',
              className,
              side === 'top'
                ? 'compact:bg-canvas compact:inset-0 compact:h-full compact:w-full! compact:translate-none compact:rounded-none compact:border-0 compact:pt-[env(safe-area-inset-top)] compact:pr-[env(safe-area-inset-right)] compact:pb-[env(safe-area-inset-bottom)] compact:pl-[env(safe-area-inset-left)]'
                : 'max-md:inset-x-0 max-md:top-auto max-md:bottom-0 max-md:w-full! max-md:translate-none max-md:rounded-t-2xl max-md:rounded-b-none max-md:border-x-0 max-md:border-t max-md:border-b-0 max-md:pr-0',
              side === 'right' && 'max-md:bg-canvas max-md:h-[calc(100%-env(safe-area-inset-top)-0.75rem)]',
              side === 'center' && 'max-md:pb-[env(safe-area-inset-bottom)]',
            )}
          >
            {side !== 'top' && (
              <span aria-hidden className="absolute top-1.5 left-1/2 z-10 h-1 w-9 -translate-x-1/2 rounded-full bg-idle md:hidden" />
            )}
            {children}
          </motion.div>
        </dialog>
      )}
    </AnimatePresence>
  )
}

export const markAsInitialFocus = (element: HTMLElement | null) => element?.setAttribute('autofocus', '')

const HANDLE_HEIGHT = 72
const CLOSE_DISTANCE = 90

function useSwipeDown(onClose: () => void, enabled: boolean) {
  const y = useMotionValue<number | string>(0)
  const start = useRef<number | null>(null)
  if (!enabled) return { y }
  const distance = (event: TouchEvent) => Math.max(0, event.changedTouches[0]!.clientY - (start.current ?? Infinity))
  const settle = () => {
    if (start.current !== null) animate(y, 0, SLIDE)
    start.current = null
  }
  return {
    y,
    onTouchStart: (event: TouchEvent<HTMLDialogElement>) => {
      const { clientY } = event.touches[0]!
      const sheet = event.currentTarget.querySelector('[data-sheet]')!
      const below = clientY - sheet.getBoundingClientRect().top
      start.current = below >= 0 && below < HANDLE_HEIGHT ? clientY : null
    },
    onTouchMove: (event: TouchEvent) => {
      if (start.current !== null) y.set(distance(event))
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
          <AnimatePresence>
            {toasts.map((toast) => (
              <motion.div
                key={toast.id}
                layout="position"
                initial={{ opacity: 0, y: 20, scale: 0.95 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, x: 40 }}
                role={toast.tone === 'error' ? 'alert' : 'status'}
                className="border-line bg-raised pointer-events-auto flex items-center gap-3 rounded-xl border px-3 py-2 shadow-2xl shadow-black/40"
              >
                {toast.tone === 'error' ? <span className="bg-bad mx-1 size-1.5 shrink-0 rounded-full" /> : <Tick className="text-accent" />}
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
              </motion.div>
            ))}
          </AnimatePresence>
        </div>,
        hosts.at(-1) ?? document.body,
      )}
    </ToastContext>
  )
}
