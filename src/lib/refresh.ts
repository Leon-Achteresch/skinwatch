import { useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'
import type { AppState } from '@/bindings/AppState'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from './api'
import { formatAgo } from './format'
import { belongsToOwner, useCommand } from './queries'

const FRESH_MS = 5 * 60_000

export function useRefreshPrices() {
  const client = useQueryClient()
  const { mutate, isPending } = useCommand('refresh_prices')
  const toast = useToast()
  const refresh = useCallback(() => {
    const state = client.getQueryData<AppState>(['state'])
    const loadedAt = state?.lastRefreshAt
    mutate(undefined, {
      onSuccess: () => {
        if (!loadedAt) return
        const ago = formatAgo(loadedAt)
        if (Date.now() - loadedAt < FRESH_MS) toast({ tone: 'info', text: `Preise sind aktuell, ${ago} geladen` })
        else if (!belongsToOwner(state)) toast({ tone: 'info', text: `Preise ${ago} geladen. Neue kommen von selbst.` })
      },
      onError: (error) => toast({ tone: 'error', text: `Nicht aktualisiert: ${errorMessage(error)}` }),
    })
  }, [client, mutate, toast])
  return { refresh, isPending }
}
