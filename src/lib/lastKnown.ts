import { dehydrate, hydrate, type QueryClient } from '@tanstack/react-query'

const KEY = 'skinwatch.last'
const KEPT = ['state', 'entries', 'plan', 'inventory', 'depot', 'alerts', 'notices', 'loadouts', 'account', 'profile']
const SAVE_MS = 2_000

export function showLastKnown(client: QueryClient) {
  for (const key of KEPT) client.setQueryDefaults([key], { gcTime: Infinity })
  try {
    hydrate(client, JSON.parse(localStorage.getItem(KEY) ?? '{}'))
  } catch {
    forgetLastKnown()
  }
}

export function keepLastKnown(client: QueryClient) {
  const cache = client.getQueryCache()
  const save = () => {
    const plans = cache.findAll({ queryKey: ['plan'] }).map(({ state }) => state.dataUpdatedAt)
    const newestPlan = Math.max(...plans)
    const { queries } = dehydrate(client, {
      shouldDehydrateQuery: ({ queryKey: [key], state }) =>
        state.data !== undefined && KEPT.includes(String(key)) && (key !== 'plan' || state.dataUpdatedAt === newestPlan),
    })
    if (!queries.length) return
    try {
      localStorage.setItem(KEY, JSON.stringify({ queries }))
    } catch {
      forgetLastKnown()
    }
  }
  let waiting = false
  return cache.subscribe((event) => {
    if (waiting || event.type !== 'updated' || event.action.type !== 'success') return
    waiting = true
    setTimeout(() => {
      waiting = false
      save()
    }, SAVE_MS)
  })
}

const forgetLastKnown = () => localStorage.removeItem(KEY)
