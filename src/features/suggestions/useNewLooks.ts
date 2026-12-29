import { useEffect, useEffectEvent, useRef } from 'react'
import { useToast } from '@/components/ui/Overlay'
import { useLooks } from '@/lib/queries'

export function useNewLooks(onOpen: (id: number) => void): number {
  const looks = useLooks().data
  const toast = useToast()
  const seen = useRef<number | null>(null)
  const open = looks?.filter(({ answeredAt }) => answeredAt === null) ?? []
  const newest = looks && Math.max(0, ...open.map(({ updatedAt }) => updatedAt))
  const tell = useEffectEvent((at: number) => {
    const look = open.find(({ updatedAt }) => updatedAt === at)
    if (look) toast({ tone: 'info', text: `${look.author ?? 'Deine KI'} schlägt vor: ${look.name}`, action: { label: 'Ansehen', run: () => onOpen(look.id) } })
  })
  useEffect(() => {
    if (newest === undefined) return
    if (seen.current !== null && newest > seen.current) tell(newest)
    seen.current = Math.max(newest, seen.current ?? 0)
  }, [newest])
  return open.length
}
