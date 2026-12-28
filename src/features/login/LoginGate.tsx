import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useEffect } from 'react'
import { on } from '@/lib/api'
import { workOffline } from '@/lib/install'
import { setConnection, usePlatform } from '@/lib/platform'
import { setPrivate } from '@/lib/privacy'

const STAYS = ['skinwatch.theme', 'skinwatch.news']

export function LoginGate({ login, children }: { login: ReactNode; children: ReactNode }) {
  const signedOut = usePlatform().mode === 'none'
  const client = useQueryClient()

  useEffect(() => {
    const subscription = on('session', setConnection)
    return () => void subscription.then((stop) => stop())
  }, [])
  useEffect(() => {
    if (!signedOut) return void workOffline().catch(() => undefined)
    client.clear()
    for (const key of Object.keys(localStorage)) if (!STAYS.includes(key)) localStorage.removeItem(key)
    setPrivate(false)
  }, [client, signedOut])

  return signedOut ? login : children
}
