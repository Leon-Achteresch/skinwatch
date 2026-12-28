import { useEffect } from 'react'
import { useToast } from '@/components/ui/Overlay'
import { call, type CopiedLists, on } from '@/lib/api'
import { usePlatform } from '@/lib/platform'

export function copiedText({ entries, loadouts, missed }: CopiedLists): string {
  const parts = [
    entries > 0 && `${entries} ${entries === 1 ? 'Eintrag' : 'Einträge'}`,
    loadouts > 0 && `${loadouts} ${loadouts === 1 ? 'Loadout' : 'Loadouts'}`,
  ].filter(Boolean)
  return [
    parts.length > 0 && `${parts.join(' und ')} von diesem Computer ${entries + loadouts === 1 ? 'ist' : 'sind'} jetzt auch auf dem Server.`,
    missed > 0 && `${missed} ${missed === 1 ? 'Teil kennt der Server nicht. Es bleibt' : 'Teile kennt der Server nicht. Sie bleiben'} nur auf diesem Computer.`,
  ]
    .filter(Boolean)
    .join(' ')
}

export function useCopiedLists() {
  const { desktop, mode } = usePlatform()
  const toast = useToast()
  const asks = desktop && mode === 'remote'
  useEffect(() => {
    if (!asks) return
    const tell = () =>
      void call('connection_copied').then(
        (copied) => {
          if (copied) toast({ tone: 'info', text: copiedText(copied) })
        },
        () => undefined,
      )
    tell()
    const subscription = on('lists-copied', tell)
    return () => void subscription.then((stop) => stop())
  }, [asks, toast])
}
