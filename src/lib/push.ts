import { useMutation, useQueryClient } from '@tanstack/react-query'
import { type AppError, call, type PushTarget } from './api'
import { type Install, useInstall } from './install'
import { getPlatform, host } from './platform'
import { useAccount } from './queries'

export interface Push {
  problem: 'unsupported' | 'install' | 'denied' | null
  enabled: boolean
  busy: boolean
  enable: () => Promise<void>
  disable: () => Promise<void>
}

function problemWith(way: Install['way']): Push['problem'] {
  if (getPlatform().native) return 'unsupported'
  if (way === 'ios') return 'install'
  if (!navigator.serviceWorker || !('PushManager' in window && 'Notification' in window)) return 'unsupported'
  return Notification.permission === 'denied' ? 'denied' : null
}

async function subscribe(): Promise<PushTarget> {
  const { key } = await call('push_key')
  if (import.meta.env.DEV && host === 'mock') return { endpoint: 'https://push.example', p256dh: key, auth: key }
  try {
    await navigator.serviceWorker.register('/sw.js')
    const { pushManager } = await navigator.serviceWorker.ready
    await (await pushManager.getSubscription())?.unsubscribe()
    const { endpoint, keys } = (await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key })).toJSON()
    return { endpoint: endpoint!, p256dh: keys!.p256dh!, auth: keys!.auth! }
  } catch {
    throw { code: 'push_failed', message: 'Dein Browser nimmt gerade keine Mitteilungen an. Versuch es später noch einmal.' } satisfies AppError
  }
}

async function enable() {
  if ((await Notification.requestPermission()) !== 'granted') return null
  return call('push_subscribe', { target: await subscribe() })
}

async function disable() {
  const account = await call('push_unsubscribe')
  const registration = await navigator.serviceWorker.getRegistration()
  await (await registration?.pushManager.getSubscription())?.unsubscribe()
  return account
}

export function usePush(): Push {
  const client = useQueryClient()
  const { way } = useInstall()
  const { data } = useAccount()
  const change = useMutation({
    mutationFn: (on: boolean) => (on ? enable() : disable()),
    onSuccess: (account) => account && client.setQueryData(['account'], account),
  })
  const problem = problemWith(way)
  const known = data?.devices.find(({ current }) => current)?.push === true
  return {
    problem,
    enabled: problem === null && known && Notification.permission === 'granted',
    busy: change.isPending,
    enable: async () => void (await change.mutateAsync(true)),
    disable: async () => void (await change.mutateAsync(false)),
  }
}
