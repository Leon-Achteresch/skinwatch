import { Bell, Boxes, RefreshCw, Scale, Search, Settings2, Store } from 'lucide-react'
import { type ComponentType, useEffect, useState } from 'react'
import { IconButton } from './components/ui/Button'
import { Kbd, StatusDot } from './components/ui/Display'
import { AlertsView } from './features/alerts/AlertsView'
import { ItemDrawer } from './features/compare/ItemDrawer'
import { InventoryView } from './features/inventory/InventoryView'
import { MarketsView } from './features/markets/MarketsView'
import { OfflineBar, OfflineState } from './features/offline/Offline'
import { Onboarding } from './features/onboarding/Onboarding'
import { PlanView } from './features/plan/PlanView'
import { SearchPalette } from './features/search/SearchPalette'
import { SettingsView } from './features/settings/SettingsView'
import { errorCode, on } from './lib/api'
import { cx } from './lib/cx'
import { formatAgo } from './lib/format'
import { useViewInHistory } from './lib/navigation'
import { shortcut, usePlatform } from './lib/platform'
import { useAppState, useLiveUpdates } from './lib/queries'
import { useRefreshPrices } from './lib/refresh'

export type View = 'plan' | 'inventory' | 'alerts' | 'markets' | 'settings'

export interface ViewProps {
  openItem: (name: string) => void
  openSearch: () => void
  goTo: (view: View) => void
}

const VIEWS: { id: View; label: string; icon: ComponentType; component: ComponentType<ViewProps> }[] = [
  { id: 'plan', label: 'Tauschplan', icon: Scale, component: PlanView },
  { id: 'inventory', label: 'Inventar', icon: Boxes, component: InventoryView },
  { id: 'alerts', label: 'Alarme', icon: Bell, component: AlertsView },
  { id: 'markets', label: 'Marktplätze', icon: Store, component: MarketsView },
  { id: 'settings', label: 'Einstellungen', icon: Settings2, component: SettingsView },
]

const VIEW_IDS = VIEWS.map(({ id }) => id)

export function App() {
  const [viewId, setViewId] = useViewInHistory(VIEW_IDS, 'plan')
  const [itemName, setItemName] = useState<string | null>(null)
  const [searching, setSearching] = useState(false)
  const state = useAppState()
  const { refresh: refreshPrices } = useRefreshPrices()
  const { online, native } = usePlatform()
  useLiveUpdates()

  useEffect(() => {
    const subscription = on('open-item', (name) => {
      if (name) setItemName(name)
    })
    return () => void subscription.then((stop) => stop())
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      const view = VIEWS[Number(event.key) - 1]
      if (event.key === 'k') setSearching(true)
      else if (event.key === 'r') refreshPrices()
      else if (view) setViewId(view.id)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [refreshPrices, setViewId])

  const data = state.data
  if (data && !data.settings.onboardingDone) return <Onboarding state={data} />

  const { component: Current, label } = VIEWS.find((view) => view.id === viewId)!
  const active = data?.markets.filter((market) => market.enabled && market.health !== 'linkOnly') ?? []
  const working = active.filter((market) => market.health === 'ok').length

  const unreachable = !data && errorCode(state.error) === 'offline'
  const refreshing = online && data?.refreshing
  const freshness = unreachable
    ? 'Keine Verbindung'
    : data?.lastRefreshAt
      ? `Preise ${formatAgo(data.lastRefreshAt)}`
      : 'Noch keine Preise'

  return (
    <div className="flex h-full flex-col md:grid md:grid-cols-[220px_1fr] md:pt-[env(safe-area-inset-top)]">
      <aside className="border-line bg-sidebar hidden min-h-0 flex-col overflow-y-auto border-r px-2 pb-3 md:flex [&>*]:shrink-0">
        <div data-tauri-drag-region className="h-11 shrink-0" />
        <button
          type="button"
          onClick={() => setSearching(true)}
          className="border-line bg-surface text-dim hover:text-ink mb-3 flex h-8 items-center gap-2 rounded-lg border px-2.5 transition-colors touch:h-11"
        >
          <Search className="size-3.5" aria-hidden />
          <span className="flex-1 text-left">Skin suchen</span>
          <Kbd>{shortcut('K')}</Kbd>
        </button>
        <nav aria-label="Hauptnavigation" className="space-y-0.5">
          {VIEWS.map(({ id, label: text, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={id === viewId ? 'page' : undefined}
              onClick={() => setViewId(id)}
              className={cx(
                'flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 font-medium transition-colors touch:h-11 [&_svg]:size-4',
                id === viewId ? 'bg-active text-ink' : 'text-soft hover:bg-surface hover:text-ink',
              )}
            >
              <Icon />
              <span className="flex-1 text-left">{text}</span>
              {id === 'alerts' && !!data?.unseenAlerts && (
                <span className="bg-accent money rounded-full px-1.5 text-[11px] leading-4 font-semibold text-black">
                  {data.unseenAlerts}
                </span>
              )}
            </button>
          ))}
        </nav>
        <div className="shrink! grow" />
        <button
          type="button"
          onClick={() => setViewId('markets')}
          className="hover:bg-surface rounded-lg px-2.5 py-2 text-left transition-colors"
        >
          <span className="flex items-center gap-2">
            <StatusDot tone={!online || unreachable ? 'bad' : refreshing ? 'busy' : working === active.length ? 'good' : 'warn'} />
            <span className="money">
              {!online || unreachable ? 'Offline' : `${working} von ${active.length} Seiten live`}
            </span>
          </span>
          <span className="text-dim block pl-3.5 text-[11px] leading-4">{freshness}</span>
        </button>
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header
          data-tauri-drag-region
          className="border-line flex h-12 shrink-0 items-center gap-2 border-b px-5 max-md:h-auto max-md:gap-0 max-md:pt-[calc(0.375rem+env(safe-area-inset-top))] max-md:pr-2 max-md:pb-1.5 max-md:pl-4"
        >
          <div className="min-w-0 flex-1">
            <h1 className="text-sm font-semibold tracking-tight max-md:text-lg">{label}</h1>
            <p className="text-dim flex items-center gap-1.5 text-[11px] leading-4 md:hidden">
              <StatusDot tone={!online || unreachable ? 'bad' : refreshing ? 'busy' : 'good'} />
              {freshness}
            </p>
          </div>
          <IconButton label="Skin suchen" className="md:hidden" onClick={() => setSearching(true)}>
            <Search />
          </IconButton>
          <IconButton
            label="Preise aktualisieren"
            disabled={refreshing}
            onClick={refreshPrices}
          >
            <RefreshCw className={refreshing ? 'animate-spin' : undefined} />
          </IconButton>
        </header>
        {!unreachable && <OfflineBar />}
        <main key={viewId} className="min-h-0 flex-1 overflow-y-auto">
          {unreachable && viewId !== 'settings' ? (
            <OfflineState onChangeServer={native ? () => setViewId('settings') : undefined} />
          ) : (
            <Current openItem={setItemName} openSearch={() => setSearching(true)} goTo={setViewId} />
          )}
        </main>
      </div>
      <nav aria-label="Hauptnavigation" className="touch:typing:hidden shrink-0 px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] max-[359px]:px-1.5 md:hidden">
        <div className="border-line bg-surface grid grid-cols-5 rounded-full border p-1 max-[359px]:px-0.5">
          {VIEWS.map(({ id, label: text, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={id === viewId ? 'page' : undefined}
              onClick={() => setViewId(id)}
              className={cx(
                'relative flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] leading-3 font-medium tracking-tight transition-colors max-[359px]:text-[9.5px] [&_svg]:size-5',
                id === viewId ? 'bg-active text-ink [&_svg]:text-accent' : 'text-soft',
              )}
            >
              <Icon />
              {text}
              {id === 'alerts' && !!data?.unseenAlerts && (
                <span className="bg-accent money absolute top-0.5 left-1/2 ml-1.5 rounded-full px-1.5 text-[10px] leading-4 font-semibold text-black">
                  {data.unseenAlerts}
                  <span className="sr-only"> neu</span>
                </span>
              )}
            </button>
          ))}
        </div>
      </nav>
      <SearchPalette open={searching} onClose={() => setSearching(false)} openItem={setItemName} />
      <ItemDrawer name={itemName} onClose={() => setItemName(null)} />
    </div>
  )
}
