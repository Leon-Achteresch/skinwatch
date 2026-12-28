import { useQuery, useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect, useState } from 'react'
import { call, on } from '@/lib/api'
import { setUnpaired, usePlatform } from '@/lib/platform'
import { ConnectDialog } from './ConnectDialog'
import { ConnectScreen } from './ConnectScreen'
import { LoginScreen } from './LoginScreen'
import { LostPairing } from './LostPairing'
import { PairingScreen } from './PairingScreen'
import { takePairingCode } from './pairingCode'
import { useCopiedLists } from './useCopiedLists'

export function PairingGate({ initialCode, children }: { initialCode: string | null; children: ReactNode }) {
  const { native, desktop, mode, unpaired } = usePlatform()
  const [code, setCode] = useState(initialCode)
  const [link, setLink] = useState<string | null>(null)
  useCopiedLists()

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
    return <BrowserEntry code={code} onCode={setCode} />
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

function BrowserEntry({ code, onCode }: { code: string | null; onCode: (code: string | null) => void }) {
  const client = useQueryClient()
  const [withCode, setWithCode] = useState(false)
  const hasLogin = useQuery({ queryKey: ['has-login'], queryFn: () => call('connection_has_login') })
  if (code === null && hasLogin.isPending) return null
  if (code === null && hasLogin.data && !withCode) return <LoginScreen onCode={() => setWithCode(true)} />
  const onLogin = () => {
    onCode(null)
    setWithCode(false)
  }
  return (
    <PairingScreen
      key={code}
      initialCode={code}
      onLogin={hasLogin.data ? onLogin : undefined}
      onPaired={() => {
        client.clear()
        onCode(null)
        setUnpaired(false)
      }}
    />
  )
}
