import { ArrowLeft } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { Loadout } from '@/bindings/Loadout'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import { Button } from '@/components/ui/Button'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { useMedia } from '@/lib/media'
import type { Choice, Names, OptionFilter } from './model'
import { SideName } from './SideSwitch'
import { Silhouette } from './Silhouette'
import { type Picked, SkinDetail } from './SkinDetail'
import { SkinList } from './SkinList'
import { slotName, weaponsFor } from './slots'

interface PickerProps {
  loadout: Loadout
  index: number
  choices: Choice[]
  items: InventoryItem[]
  ownedNames: Names
  leftCents: number | null
  saving: boolean
  onSave: (slots: LoadoutSlot[]) => void
  onClose: () => void
  openItem: (name: string) => void
}

export const SkinPicker = ({ open, ...props }: Omit<PickerProps, 'index'> & { open: number | null }) => (
  <Dialog
    open={open !== null}
    onClose={props.onClose}
    label="Skin wählen"
    className="h-[min(820px,92%)] w-[min(1160px,94vw)] overflow-hidden! max-md:h-[calc(100%-env(safe-area-inset-top)-0.75rem)] max-md:max-h-none!"
  >
    {open !== null && <Picker key={open} {...props} index={open} />}
  </Dialog>
)

function Picker(props: PickerProps) {
  const { loadout, index, choices, items, leftCents, onClose } = props
  const before = loadout.slots[index]!
  const sideBySide = useMedia('(min-width: 58rem)')
  const [weapon, setWeapon] = useState(before.weapon)
  const [picked, setPicked] = useState<Picked | null>(() => {
    const now = choices.find(({ item }) => item.name === before.skin)
    return now ? { item: now.item, variant: now.item.name } : null
  })
  const [filter, setFilter] = useState<OptionFilter>({
    query: '',
    type: '',
    rarity: '',
    maxCents: leftCents !== null && leftCents > 0 ? leftCents : null,
    sort: 'priciest',
  })
  const list = useRef<HTMLElement>(null)
  const opener = useRef<HTMLElement>(null)
  const backToList = () => {
    flushSync(() => setPicked(null))
    const target = opener.current ?? list.current
    target?.focus()
  }
  const slot = useMemo(() => ({ ...before, weapon }), [before, weapon])
  const used = loadout.slots.filter((other) => other.team === before.team && other !== before).map((other) => other.weapon)
  return (
    <div className="flex h-full flex-col">
      <DialogHeader
        title={
          <span className="flex items-center gap-2">
            <Silhouette size="small" slot={slot} className="-ml-1 h-7 w-10" />
            <span className="truncate">{slotName(slot)}</span>
            <SideName team={slot.team} />
          </span>
        }
        onClose={onClose}
      >
        {!sideBySide && picked && (
          <Button variant="ghost" className="px-3!" onClick={backToList}>
            <ArrowLeft className="size-3.5" aria-hidden /> {before.skin ? 'Anderer Skin' : 'Alle Skins'}
          </Button>
        )}
      </DialogHeader>
      <div className="flex min-h-0 flex-1">
        {(sideBySide || picked) && (
          <SkinDetail
            {...props}
            slot={slot}
            picked={picked}
            sideBySide={sideBySide}
            maxCents={filter.maxCents}
            onVariant={(variant) => setPicked((now) => now && { ...now, variant })}
          />
        )}
        <section
          ref={list}
          tabIndex={-1}
          aria-label="Skins"
          hidden={!sideBySide && picked !== null}
          onClickCapture={({ target }) => {
            opener.current = (target as Element).closest('button')
          }}
          className="flex min-w-0 flex-1 flex-col outline-none"
        >
          <SkinList
            slot={slot}
            weapons={weaponsFor(slot.group, slot.team).filter((name) => name === weapon || !used.includes(name))}
            items={items}
            filter={filter}
            picked={picked}
            onFilter={(patch) => setFilter({ ...filter, ...patch })}
            onWeapon={(next) => {
              setWeapon(next)
              setPicked(null)
            }}
            onPick={setPicked}
          />
        </section>
      </div>
    </div>
  )
}
