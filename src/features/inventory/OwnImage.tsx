import type { ComponentProps } from 'react'
import { isDecorated } from '@/components/ui/Decor'
import { ItemImage } from '@/components/ui/Display'
import { useStoredInventory } from '@/lib/queries'

export function OwnImage({ name, ...image }: { name: string | null } & Omit<ComponentProps<typeof ItemImage>, 'decor'>) {
  const items = useStoredInventory().data?.items
  return <ItemImage {...image} decor={items?.find((owned) => owned.item.name === name && isDecorated(owned))} />
}
