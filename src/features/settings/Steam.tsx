import { ChevronRight } from 'lucide-react'
import { ItemImage } from '@/components/ui/Display'
import { AutoLoad } from '@/features/matches/AutoLoad'
import { countPieces, stackValue } from '@/features/inventory/model'
import { formatAgo, formatCount } from '@/lib/format'
import { useAppState, useStoredInventory } from '@/lib/queries'
import { Loaded } from './Loaded'
import { Group } from './Row'
import type { SectionProps } from './SettingsView'
import { SteamAccountRow, SteamConnect } from './SteamConnect'

const SHOWN_SKINS = 6

export const Steam = ({ goTo }: SectionProps) => (
  <Loaded query={useAppState()}>
    {({ account }) =>
      account ? (
        <>
          <Group note="Trennst du Steam, verschwindet dein Inventar aus Skinwatch. Deine Listen bleiben.">
            <SteamAccountRow account={account} />
          </Group>
          <AutoLoad />
          <LoadedSkins onOpen={() => goTo('inventory')} />
        </>
      ) : (
        <Group>
          <div className="mx-auto max-w-sm p-5">
            <SteamConnect />
          </div>
        </Group>
      )
    }
  </Loaded>
)

function LoadedSkins({ onOpen }: { onOpen: () => void }) {
  const { data } = useStoredInventory()
  if (!data?.fetchedAt || !data.items.length) return null
  const pieces = countPieces(data.items)
  const best = data.items
    .filter(({ item }) => item.imageUrl)
    .toSorted((a, b) => (stackValue(b) ?? 0) - (stackValue(a) ?? 0))
    .slice(0, SHOWN_SKINS)
  return (
    <Group title="Dein Inventar" index={1}>
      <button type="button" onClick={onOpen} className="hover:bg-raised/60 active:bg-raised block w-full rounded-2xl p-4 text-left -outline-offset-2">
        <span className="grid grid-cols-6 gap-2 max-md:grid-cols-3">
          {best.map(({ assetId, item, ...owned }) => (
            <ItemImage key={assetId} src={item.imageUrl} glow={item.rarityColor} decor={owned} className="h-16 w-full rounded-xl" />
          ))}
        </span>
        <span className="mt-3 flex items-center gap-3">
          <span className="min-w-0 flex-1">
            <span className="block font-medium">
              {formatCount(pieces)} {pieces === 1 ? 'Skin' : 'Skins'}
            </span>
            <span className="text-dim block text-xs">Geladen {formatAgo(data.fetchedAt)}</span>
          </span>
          <ChevronRight className="text-dim size-4 shrink-0" aria-hidden />
        </span>
      </button>
    </Group>
  )
}
