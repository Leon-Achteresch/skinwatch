import type { LucideIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { createContext, type KeyboardEvent, type ReactNode, useContext, useEffect, useId, useRef, useState } from 'react'
import { cx } from '@/lib/cx'

const CloseMenu = createContext(() => undefined as void)
const HIDDEN = { opacity: 0, y: 6, scale: 0.97 }

export function Menu({ label, face, header, faceClass, children }: {
  label: string
  face: ReactNode
  header?: ReactNode
  faceClass?: string
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const id = useId()
  const close = () => {
    setOpen(false)
    button.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    list.current?.querySelector<HTMLElement>('[role=menuitem]')?.focus()
    const onPointerDown = ({ target }: PointerEvent) => {
      if (!root.current?.contains(target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  const onKeyDown = (event: KeyboardEvent) => {
    if (!open) return
    if (event.key === 'Tab') return setOpen(false)
    if (event.key === 'Escape') close()
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const items = [...list.current!.querySelectorAll<HTMLElement>('[role=menuitem]')]
      const at = items.indexOf(document.activeElement as HTMLElement) + (event.key === 'ArrowDown' ? 1 : -1)
      items[(at + items.length) % items.length]?.focus()
    } else return
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <div ref={root} onKeyDown={onKeyDown} className="relative">
      <motion.button
        ref={button}
        type="button"
        aria-label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
        whileTap={{ scale: 0.98 }}
        className={faceClass}
      >
        {face}
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.div
            ref={list}
            initial={HIDDEN}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ ...HIDDEN, transition: { duration: 0.12 } }}
            className="border-line bg-surface absolute bottom-full left-0 z-40 mb-2 w-60 origin-bottom-left rounded-2xl border p-1.5 shadow-2xl shadow-black/40"
          >
            {header}
            <div id={id} role="menu" aria-label={label}>
              <CloseMenu value={close}>{children}</CloseMenu>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export function MenuItem({ icon: Icon, onSelect, danger, hint, children }: {
  icon: LucideIcon
  onSelect: () => void
  danger?: boolean
  hint?: ReactNode
  children: ReactNode
}) {
  const close = useContext(CloseMenu)
  return (
    <button
      type="button"
      role="menuitem"
      tabIndex={-1}
      onClick={() => {
        close()
        onSelect()
      }}
      className={cx(
        'hover:bg-raised focus-visible:bg-raised flex h-9 w-full items-center gap-2.5 rounded-xl px-2.5 text-left font-medium focus-visible:outline-none touch:h-11',
        danger ? 'text-alarm' : 'text-soft hover:text-ink focus-visible:text-ink',
      )}
    >
      <Icon className="size-4 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint}
    </button>
  )
}

export const MenuLine = () => <div role="separator" className="border-line mx-2 my-1.5 border-t" />
