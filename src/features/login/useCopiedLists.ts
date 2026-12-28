import { useEffect } from 'react'
import { useToast } from '@/components/ui/Overlay'
import { call, type CopiedLists, on } from '@/lib/api'
import { usePlatform } from '@/lib/platform'

const parts = new Intl.ListFormat('de')

export function copiedText({ entries, loadouts, inventory, missed }: CopiedLists): string {
  const copied = [
    entries > 0 && `${entries} ${entries === 1 ? 'Eintrag' : 'Einträge'}`,
    loadouts > 0 && `${loadouts} ${loadouts === 1 ? 'Loadout' : 'Loadouts'}`,
    inventory && 'dein Inventar',
  ].filter((part) => part !== false)
  const one = entries + loadouts + Number(inventory) === 1
  return [
    copied.length > 0 && `Von diesem Computer ${one ? 'ist' : 'sind'} jetzt in deinem Konto: ${parts.format(copied)}.`,
    missed > 0 && `${missed} ${missed === 1 ? 'Teil ließ' : 'Teile ließen'} sich nicht übernehmen.`,
  ]
    .filter(Boolean)
    .join(' ')
}

export function useCopiedLists() {
  const { desktop } = usePlatform()
  const toast = useToast()
  useEffect(() => {
    if (!desktop) return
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
  }, [desktop, toast])
}
