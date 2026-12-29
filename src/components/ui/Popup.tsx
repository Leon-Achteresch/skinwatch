import { AnimatePresence, motion } from 'motion/react'
import { type KeyboardEvent, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { cx } from '@/lib/cx'

const HIDDEN = { opacity: 0, y: -6, scale: 0.96 }
const EDGE = 12

export function Popup({ label, face, faceClass, title, className, children }: {
  label: string
  face: ReactNode
  faceClass?: string
  title?: string
  className?: string
  children: ReactNode | ((close: () => void) => ReactNode)
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const panel = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    const onPointerDown = ({ target }: PointerEvent) => {
      if (!root.current?.contains(target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])
  useLayoutEffect(() => {
    if (!open || !root.current || !panel.current) return
    const { left, right } = root.current.getBoundingClientRect()
    const { offsetWidth } = panel.current
    const start = Math.max(EDGE, Math.min(right - offsetWidth, innerWidth - offsetWidth - EDGE)) - left
    panel.current.style.left = `${start}px`
    panel.current.style.transformOrigin = `${(right - left) / 2 - start}px 0`
    panel.current.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' })
  }, [open])
  const onKeyDown = (event: KeyboardEvent) => {
    if (!open || event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    event.stopPropagation()
    close()
  }
  return (
    <div ref={root} onKeyDown={onKeyDown} className="relative shrink-0">
      <motion.button
        ref={button}
        type="button"
        aria-label={label}
        title={title}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        whileTap={{ scale: 0.95 }}
        className={cx(faceClass, open && 'bg-active! text-ink!')}
      >
        {face}
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={panel}
            id={id}
            role="dialog"
            aria-label={label}
            initial={HIDDEN}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ ...HIDDEN, transition: { duration: 0.12 } }}
            className={cx(
              'border-line bg-surface absolute top-full z-40 mt-2 w-72 scroll-mb-4 max-w-[calc(100vw-1.5rem)] rounded-2xl border p-3 shadow-2xl shadow-black/40',
              className,
            )}
          >
            {typeof children === 'function' ? children(close) : children}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export const ICON_FACE =
  'text-dim hover:bg-raised hover:text-ink inline-flex size-7 items-center justify-center rounded-full [&_svg]:size-4 touch:size-11 touch:[&_svg]:size-5'
export const PILL_FACE =
  'bg-raised text-ink hover:bg-active inline-flex h-8 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium whitespace-nowrap touch:h-11 [&_svg]:size-3.5'

export const PopupAction = ({ icon, onClick, disabled, children }: { icon: ReactNode; onClick: () => void; disabled?: boolean; children: ReactNode }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className="text-soft hover:bg-raised hover:text-ink flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-left font-medium disabled:opacity-50 touch:h-11 [&_svg]:size-4 [&_svg]:shrink-0"
  >
    {icon}
    {children}
  </button>
)

export const PopupRow = ({ label, hint, children }: { label: ReactNode; hint?: string; children: ReactNode }) => (
  <div className="flex min-h-10 items-center justify-between gap-3 px-1 touch:min-h-12">
    <span className="min-w-0">
      {label}
      {hint && <span className="text-dim block text-[11px] leading-4">{hint}</span>}
    </span>
    {children}
  </div>
)

export const InfoPopup = ({ label, children }: { label: string; children: ReactNode }) => (
  <Popup
    label={label}
    title={label}
    className="text-soft text-xs leading-5"
    faceClass="border-line text-dim hover:text-ink relative inline-flex size-6 items-center justify-center rounded-full border font-mono text-[11px] touch:size-9 touch:after:absolute touch:after:-inset-1"
    face="?"
  >
    {children}
  </Popup>
)

export const Count = ({ value }: { value: number }) => (
  <AnimatePresence>
    {value > 0 && (
      <motion.span
        aria-hidden
        initial={{ scale: 0 }}
        animate={{ scale: 1 }}
        exit={{ scale: 0 }}
        className="bg-accent text-on-accent money -mr-1.5 flex size-4.5 items-center justify-center rounded-full text-[10px] font-semibold"
      >
        {value}
      </motion.span>
    )}
  </AnimatePresence>
)
