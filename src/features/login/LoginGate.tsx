import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect } from 'react'
import { on } from '@/lib/api'
import { forgetLastKnown } from '@/lib/lastKnown'
import { setConnection, usePlatform } from '@/lib/platform'

export function LoginGate({ login, children }: { login: ReactNode; children: ReactNode }) {
  const signedOut = usePlatform().mode === 'none'
  const client = useQueryClient()

  useEffect(() => {
    const subscription = on('session', setConnection)
    return () => void subscription.then((stop) => stop())
  }, [])
  useEffect(() => {
    if (!signedOut) return
    client.clear()
    forgetLastKnown()
  }, [client, signedOut])

  return signedOut ? login : children
}
