import { Check } from 'lucide-react'
import { motion } from 'motion/react'
import type { CSSProperties } from 'react'
import { cx } from '@/lib/cx'
import { setTheme, type Theme, THEMES, useTheme } from '@/lib/theme'

export const THEME_LABELS: Record<Theme, string> = { dark: 'Dunkel', light: 'Hell', system: 'Automatisch' }
const COLORS = {
  dark: { canvas: '#101012', surface: '#1a1a1c', active: '#2a2a2d', line: '#2a2a2a', ink: '#f5f5f5' },
  light: { canvas: '#f5f5f6', surface: '#ffffff', active: '#e3e3e7', line: '#e2e2e6', ink: '#111113' },
}

export function Look() {
  const theme = useTheme()
  return (
    <div role="radiogroup" aria-label="Aussehen" className="grid grid-cols-3 gap-3 max-[359px]:gap-2">
      {THEMES.map((value) => {
        const active = value === theme
        return (
          <motion.button
            key={value}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setTheme(value)}
            whileHover={{ y: -2 }}
            whileTap={{ scale: 0.96 }}
            className={cx('bg-surface rounded-2xl border p-1.5 text-left', active ? 'border-accent' : 'border-line hover:border-idle')}
          >
            <span aria-hidden className="border-line relative block h-26 overflow-hidden rounded-xl border max-md:h-22">
              <MiniApp colors={value === 'light' ? 'light' : 'dark'} />
              {value === 'system' && <MiniApp colors="light" className="[clip-path:polygon(100%_0,100%_100%,0_100%)]" />}
              {active && (
                <motion.span
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ type: 'spring', visualDuration: 0.3, bounce: 0.5 }}
                  className="bg-accent text-on-accent absolute top-1.5 right-1.5 flex size-5 items-center justify-center rounded-full"
                >
                  <Check className="size-3.5" strokeWidth={3} />
                </motion.span>
              )}
            </span>
            <span className="block truncate py-2 text-center text-xs font-medium">{THEME_LABELS[value]}</span>
          </motion.button>
        )
      })}
    </div>
  )
}

function MiniApp({ colors, className }: { colors: keyof typeof COLORS; className?: string }) {
  const style = Object.fromEntries(Object.entries(COLORS[colors]).map(([name, color]) => [`--color-${name}`, color])) as CSSProperties
  return (
    <span style={style} className={cx('bg-canvas absolute inset-0 flex', className)}>
      <span className="border-line flex w-[28%] flex-col gap-1.5 border-r p-2">
        <span className="bg-active h-1.5 rounded-full" />
        <span className="bg-active h-1.5 w-2/3 rounded-full" />
        <span className="bg-active h-1.5 w-4/5 rounded-full" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-1.5 p-2">
        <span className="bg-ink h-1.5 w-1/2 rounded-full" />
        <span className="border-line bg-surface flex flex-1 flex-col justify-end gap-1.5 rounded-md border p-1.5">
          <span className="bg-active h-1.5 w-3/4 rounded-full" />
          <span className="bg-accent h-1.5 w-1/3 rounded-full" />
        </span>
      </span>
    </span>
  )
}
