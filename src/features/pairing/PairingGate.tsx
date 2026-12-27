import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useState } from 'react'
import { on } from '@/lib/api'
import { setUnpaired, usePlatform } from '@/lib/platform'
import { ConnectDialog } from './ConnectDialog'
import { ConnectScreen } from './ConnectScreen'
import { LostPairing } from './LostPairing'
import { PairingScreen } from './PairingScreen'
import { takePairingCode } from './pairingCode'

export function PairingGate({ initialCode, children }: { initialCode: string | null; children: ReactNode }) {
  const client = useQueryClient()
  const { native, desktop, mode, unpaired } = usePlatform()
  const [code, setCode] = useState(initialCode)
  const [link, setLink] = useState<string | null>(null)

  useEffect(() => {
    const subscriptions = [on('unpaired', () => setUnpaired(true)), ...(native ? [on('open-pairing', setLink)] : [])]
    const onHashChange = () => {
      const next = takePairingCode()
      if (next) setCode(next)
    }
    window.addEventListener('hashchange', onHashChange)
    return () => {
      for (const subscription of subscriptions) void subscription.then((stop) => stop())
      window.removeEventListener('hashchange', onHashChange)
    }
  }, [native])

  if (!native) {
    if (code === null && !unpaired) return children
    return (
      <PairingScreen
        key={code}
        initialCode={code}
        onPaired={() => {
          client.clear()
          setCode(null)
          setUnpaired(false)
        }}
      />
    )
  }
  if (mode === 'none' || (unpaired && !desktop)) {
    return <ConnectScreen key={link} link={link ?? ''} lost={unpaired} onConnected={() => setLink(null)} />
  }
  return (
    <>
      {unpaired ? <LostPairing onConnect={() => setLink('')} /> : children}
      <ConnectDialog link={link} onClose={() => setLink(null)} />
    </>
  )
}
