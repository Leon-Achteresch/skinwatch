import { useState } from 'react'
import type { InventoryItem } from '@/bindings/InventoryItem'
import type { NewPurchase } from '@/bindings/NewPurchase'
import { MoneyInput } from '@/components/ui/Controls'
import { Swap } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatSignedMoney } from '@/lib/format'
import { useCommand } from '@/lib/queries'
import { gainOf } from './depot'
import { formatFloat } from './model'

export function useSavePurchase({ assetId }: InventoryItem) {
  const save = useCommand('set_purchase')
  const toast = useToast()
  const [refused, setRefused] = useState(0)
  const run = (purchase: NewPurchase | null) =>
    save.mutate(
      { assetId, purchase },
      {
        onError: (error) => {
          setRefused((count) => count + 1)
          toast({ tone: 'error', text: errorMessage(error) })
        },
      },
    )
  return { save: run, refused }
}

export const copyName = ({ item, floatValue }: InventoryItem) =>
  floatValue === null ? item.name : `${item.name}, Float ${formatFloat(floatValue)}`

export function PaidInput({ owned }: { owned: InventoryItem }) {
  const { save, refused } = useSavePurchase(owned)
  const { quantity, purchase } = owned
  return (
    <MoneyInput
      key={refused}
      label={`Kaufpreis ${copyName(owned)}`}
      placeholder={quantity > 1 ? 'je Stück' : 'Bezahlt'}
      cents={purchase?.priceCents ?? null}
      onCommit={(priceCents) => save(priceCents === null ? null : { priceCents, boughtAt: purchase?.boughtAt ?? null })}
    />
  )
}

export function Gain({ owned }: { owned: InventoryItem }) {
  const gain = gainOf(owned)
  if (gain === null) return null
  return (
    <Swap value={String(gain)}>
      <span className={cx('money font-semibold', gain < 0 ? 'text-warn' : 'text-accent')}>{formatSignedMoney(gain)}</span>
    </Swap>
  )
}
