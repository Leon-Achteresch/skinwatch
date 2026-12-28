import { useEffect, useMemo, useRef } from 'react'
import type { ViewProps } from '@/App'
import { useToast } from '@/components/ui/Overlay'
import { useAlerts, useAppState, useCommand, useEntries, useLoadouts, useProfile, useStoredInventory } from '@/lib/queries'
import { BADGES, earnedNow, type Known } from './badges'

const SETTLE_MS = 1_500

export function useKnown(): Known {
  const connected = !!useAppState().data?.account
  const entries = useEntries().data
  const alerts = useAlerts().data
  const items = useStoredInventory().data?.items
  const loadouts = useLoadouts().data
  return useMemo(
    () => ({ connected, entries: entries ?? [], alerts: alerts ?? [], items: items ?? [], loadouts: loadouts ?? [] }),
    [connected, entries, alerts, items, loadouts],
  )
}

export function useEarnBadges(goTo: ViewProps['goTo'], ready: boolean) {
  const known = useKnown()
  const badges = useProfile().data?.badges
  const { mutate } = useCommand('earn_badges')
  const toast = useToast()
  const asked = useRef(new Set<string>())
  useEffect(() => {
    if (!ready || !badges) return
    const ids = earnedNow(known).filter((id) => !(id in badges) && !asked.current.has(id))
    if (!ids.length) return
    const text = ids.length === 1 ? `Abzeichen verdient: ${BADGES.find(({ id }) => id === ids[0])!.name}` : `${ids.length} Abzeichen verdient`
    const timer = setTimeout(() => {
      for (const id of ids) asked.current.add(id)
      mutate({ ids }, { onSuccess: () => toast({ tone: 'info', text, action: { label: 'Ansehen', run: () => goTo('profile') } }) })
    }, SETTLE_MS)
    return () => clearTimeout(timer)
  }, [ready, badges, known, mutate, toast, goTo])
}
