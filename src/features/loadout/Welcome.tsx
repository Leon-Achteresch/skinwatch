import { Bot, Plus } from 'lucide-react'
import { motion } from 'motion/react'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import { Button } from '@/components/ui/Button'
import { Rise } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { SideGlow } from './SideSwitch'
import { Silhouette } from './Silhouette'
import { LIFT, TILE, TileGlow } from './Tile'

const CARDS: (Pick<LoadoutSlot, 'group' | 'weapon'> & { color: string })[] = [
  { group: 'pistol', weapon: 'Desert Eagle', color: '#8847ff' },
  { group: 'rifle', weapon: 'AWP', color: '#d32ce6' },
  { group: 'knife', weapon: null, color: '#e4ae39' },
  { group: 'rifle', weapon: 'AK-47', color: '#eb4b4b' },
  { group: 'gloves', weapon: null, color: '#4b69ff' },
]
const MIDDLE = 2

export const Welcome = ({ busy, disabled, onCreate, onAi }: { busy: boolean; disabled: boolean; onCreate: () => void; onAi: () => void }) => (
  <div className="relative isolate flex min-h-full flex-col items-center justify-center gap-8 overflow-hidden px-6 py-12 text-center">
    <SideGlow team="t" />
    <div aria-hidden className="flex">
      {CARDS.map(({ color, ...slot }, index) => {
        const offset = index - MIDDLE
        const drop = offset ** 2 * 7
        return (
          <motion.div
            key={slot.weapon ?? slot.group}
            initial={{ opacity: 0, x: offset * -70, y: 60, rotate: 0 }}
            animate={{ opacity: 1, x: 0, y: drop, rotate: offset * 7 }}
            transition={{ type: 'spring', visualDuration: 0.6, bounce: 0.35, delay: 0.08 + Math.abs(offset) * 0.05 }}
            className="relative -mx-1.5 h-40 w-32 max-md:h-28 max-md:w-[78px]"
            style={{ zIndex: MIDDLE - Math.abs(offset) }}
          >
            <motion.div {...LIFT} className={cx(TILE, 'bg-surface justify-center')}>
              <TileGlow color={color} />
              <motion.span variants={{ rest: { opacity: 0.6, scale: 1 }, hover: { opacity: 1, scale: 1.12 } }} className="relative block h-24 max-md:h-14">
                <Silhouette slot={{ ...slot, team: 't' }} className="size-full" />
              </motion.span>
            </motion.div>
          </motion.div>
        )
      })}
    </div>
    <Rise index={6} className="max-w-md">
      <h2 className="text-2xl font-semibold tracking-tight">Plan dein Loadout</h2>
      <p className="text-soft mt-2">Such dir für jede Waffe einen Skin aus. Was du schon besitzt, ist gleich drin. Dann siehst du, was der Rest kostet.</p>
    </Rise>
    <Rise index={8} className="flex flex-wrap justify-center gap-2">
      <Button className="h-10! px-5!" onClick={onAi}>
        <Bot className="size-4" aria-hidden /> KI bauen lassen
      </Button>
      <Button variant="primary" className="h-10! px-5!" busy={busy} disabled={disabled} onClick={onCreate}>
        <Plus className="size-4" aria-hidden /> Loadout anlegen
      </Button>
    </Rise>
  </div>
)
