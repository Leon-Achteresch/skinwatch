import { ArrowLeft, Bell, Boxes, Crosshair, RefreshCw, Scale, Search, Settings2, Shirt, Store } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type ComponentType, type ReactNode, useCallback, useEffect, useState } from 'react'
import { IconButton } from './components/ui/Button'
import { Kbd, StatusDot } from './components/ui/Display'
import { ActivePill, Rise, Spin } from './components/ui/Motion'
import { AlertsView } from './features/alerts/AlertsView'
import { InventoryView } from './features/inventory/InventoryView'
import { LoadoutView } from './features/loadout/LoadoutView'
import { useCopiedLists } from './features/login/useCopiedLists'
import { MarketsView } from './features/markets/MarketsView'
import { OfflineBar, OfflineState } from './features/offline/Offline'
import { Onboarding } from './features/onboarding/Onboarding'
import { PlanView } from './features/plan/PlanView'
import { SearchPalette } from './features/search/SearchPalette'
import { SettingsView } from './features/settings/SettingsView'
import { RestartButton } from './features/settings/Updates'
import { SkinPage } from './features/skin/SkinPage'
import { TryOnView } from './features/tryon/TryOnView'
import { errorCode, on } from './lib/api'
import { cx } from './lib/cx'
import { formatAgo, splitName } from './lib/format'
import { useViewInHistory } from './lib/navigation'
import { shortcut, usePlatform } from './lib/platform'
import { useAppState, useFreshInventory, useLiveUpdates } from './lib/queries'
import { useRefreshPrices } from './lib/refresh'

export type View = 'home' | 'plan' | 'loadout' | 'tryon' | 'inventory' | 'alerts' | 'markets' | 'profile' | 'settings'
export type SettingsSection = 'account' | 'security' | 'steam' | 'notifications' | 'look' | 'app' | 'data' | 'help' | 'operator'

export interface ViewProps {
  openItem: (name: string) => void
  openSearch: () => void
  goTo: (view: View, section?: SettingsSection) => void
  section?: SettingsSection
  covered?: boolean
}

const VIEWS: { id: View; label: string; short?: string; icon: ComponentType; component: ComponentType<ViewProps> }[] = [
  { id: 'plan', label: 'Tauschplan', short: 'Plan', icon: Scale, component: PlanView },
  { id: 'loadout', label: 'Loadout', icon: Crosshair, component: LoadoutView },
  { id: 'tryon', label: 'Anprobe', icon: Shirt, component: TryOnView },
  { id: 'inventory', label: 'Inventar', icon: Boxes, component: InventoryView },
  { id: 'alerts', label: 'Alarme', icon: Bell, component: AlertsView },
  { id: 'markets', label: 'Marktplätze', short: 'Märkte', icon: Store, component: MarketsView },
  { id: 'settings', label: 'Einstellungen', icon: Settings2, component: SettingsView },
]

const VIEW_IDS = VIEWS.map(({ id }) => id)
const TABS = VIEWS.filter(({ id }) => id !== 'settings')

export function App() {
  const [viewId, setViewInHistory] = useViewInHistory(VIEW_IDS, 'plan')
  const [skin, setSkin] = useState<{ name: string; id: number } | null>(null)
  const [searching, setSearching] = useState(false)
  const state = useAppState()
  const { refresh: refreshPrices } = useRefreshPrices()
  const { online } = usePlatform()
  useLiveUpdates()
  useCopiedLists()
  useFreshInventory(online && !!state.data?.account)

  const openItem = useCallback((name: string) => setSkin((current) => ({ name, id: (current?.id ?? 0) + 1 })), [])
  const closeItem = () => setSkin(null)
  const setViewId = useCallback(
    (id: View) => {
      setSkin(null)
      setViewInHistory(id)
    },
    [setViewInHistory],
  )

  useEffect(() => {
    const subscription = on('open-item', (name) => {
      if (name) openItem(name)
    })
    return () => void subscription.then((stop) => stop())
  }, [openItem])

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
  const freshness = unreachable ? 'Keine Verbindung' : data?.lastRefreshAt ? `Preise ${formatAgo(data.lastRefreshAt)}` : 'Noch keine Preise'

  return (
    <div className="flex h-full flex-col md:grid md:grid-cols-[220px_1fr] md:pt-[env(safe-area-inset-top)]">
      <aside className="border-line bg-sidebar hidden min-h-0 flex-col overflow-y-auto border-r px-2 pb-3 md:flex [&>*]:shrink-0">
        <div data-tauri-drag-region className="h-11 shrink-0" />
        <motion.button
          type="button"
          onClick={() => setSearching(true)}
          whileTap={{ scale: 0.98 }}
          className="border-line bg-surface text-dim hover:text-ink mb-3 flex h-8 items-center gap-2 rounded-lg border px-2.5 touch:h-11"
        >
          <Search className="size-3.5" aria-hidden />
          <span className="flex-1 text-left">Skin suchen</span>
          <Kbd>{shortcut('K')}</Kbd>
        </motion.button>
        <nav aria-label="Hauptnavigation" className="space-y-0.5">
          {VIEWS.map(({ id, label: text, icon: Icon }) => (
            <motion.button
              key={id}
              type="button"
              aria-current={id === viewId ? 'page' : undefined}
              onClick={() => setViewId(id)}
              whileHover="hover"
              whileTap="press"
              className={cx(
                'relative flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 font-medium touch:h-11 [&_svg]:size-4',
                id === viewId ? 'text-ink' : 'text-soft hover:bg-surface hover:text-ink',
              )}
            >
              {id === viewId && <ActivePill id="sidebar" value={viewId} radius={8} />}
              <ViewIcon icon={Icon} />
              <span className="relative flex-1 text-left">{text}</span>
              <AnimatePresence>
                {id === 'alerts' && !!data?.unseenAlerts && <Unseen className="relative text-[11px]">{data.unseenAlerts}</Unseen>}
              </AnimatePresence>
            </motion.button>
          ))}
        </nav>
        <div className="shrink! grow" />
        <RestartButton className="mb-2 w-full" />
        <button type="button" onClick={() => setViewId('markets')} className="hover:bg-surface rounded-lg px-2.5 py-2 text-left">
          <span className="flex items-center gap-2">
            <StatusDot tone={!online || unreachable ? 'bad' : refreshing ? 'busy' : working === active.length ? 'good' : 'warn'} />
            <span className="money">{!online || unreachable ? 'Offline' : `${working} von ${active.length} Seiten live`}</span>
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
            {skin ? (
              <Rise key={skin.id} className="flex min-w-0 items-center gap-1.5">
                <motion.button
                  type="button"
                  aria-label={`Zurück zu ${label}`}
                  onClick={closeItem}
                  whileTap={{ scale: 0.95 }}
                  className="text-soft hover:text-ink touch:h-11 -ml-1.5 flex h-8 shrink-0 items-center gap-1.5 rounded-lg px-1.5"
                >
                  <ArrowLeft className="size-4" aria-hidden />
                  {label}
                </motion.button>
                <span aria-hidden className="text-dim">
                  /
                </span>
                <h1 className="truncate font-semibold">{splitName(skin.name).title}</h1>
              </Rise>
            ) : (
              <h1 className="text-sm font-semibold tracking-tight max-md:text-lg">{label}</h1>
            )}
            <p className={cx('text-dim flex items-center gap-1.5 text-[11px] leading-4 md:hidden', skin && 'hidden')}>
              <StatusDot tone={!online || unreachable ? 'bad' : refreshing ? 'busy' : 'good'} />
              {freshness}
            </p>
          </div>
          <IconButton label="Skin suchen" className="md:hidden" onClick={() => setSearching(true)}>
            <Search />
          </IconButton>
          <IconButton label="Preise aktualisieren" disabled={refreshing} onClick={refreshPrices}>
            <Spin active={refreshing}>
              <RefreshCw />
            </Spin>
          </IconButton>
          <IconButton
            label="Einstellungen"
            aria-current={viewId === 'settings' ? 'page' : undefined}
            className={cx('md:hidden', viewId === 'settings' && 'text-accent!')}
            onClick={() => setViewId('settings')}
          >
            <Settings2 />
          </IconButton>
        </header>
        {!unreachable && <OfflineBar />}
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          <motion.main
            key={viewId}
            layoutScroll
            inert={skin !== null}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            className="isolate min-h-0 flex-1 overflow-y-auto"
          >
            {unreachable && viewId !== 'settings' ? (
              <OfflineState />
            ) : (
              <Current openItem={openItem} openSearch={() => setSearching(true)} goTo={setViewId} covered={skin !== null} />
            )}
          </motion.main>
          <AnimatePresence>{skin && <SkinPage key={skin.id} name={skin.name} onClose={closeItem} />}</AnimatePresence>
        </div>
      </div>
      <nav
        aria-label="Hauptnavigation"
        className="touch:typing:hidden shrink-0 px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] max-[359px]:px-1.5 md:hidden"
      >
        <div className="border-line bg-surface grid grid-cols-6 rounded-full border p-1 max-[359px]:px-0.5">
          {TABS.map(({ id, label: text, short = text, icon: Icon }) => (
            <motion.button
              key={id}
              type="button"
              aria-label={short === text ? undefined : text}
              aria-current={id === viewId ? 'page' : undefined}
              onClick={() => setViewId(id)}
              whileTap="press"
              className={cx(
                'relative flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] leading-3 font-medium tracking-tight max-[359px]:text-[9.5px] [&_svg]:size-5',
                id === viewId ? 'text-ink [&_svg]:text-accent' : 'text-soft',
              )}
            >
              {id === viewId && <ActivePill id="tabs" value={viewId} />}
              <ViewIcon icon={Icon} />
              <span className="relative">{short}</span>
              <AnimatePresence>
                {id === 'alerts' && !!data?.unseenAlerts && (
                  <Unseen className="absolute top-0.5 left-1/2 ml-1.5 text-[10px]">
                    {data.unseenAlerts}
                    <span className="sr-only"> neu</span>
                  </Unseen>
                )}
              </AnimatePresence>
            </motion.button>
          ))}
        </div>
      </nav>
      <SearchPalette open={searching} onClose={() => setSearching(false)} openItem={openItem} />
    </div>
  )
}

const WIGGLE = { type: 'spring', visualDuration: 0.25, bounce: 0.5 } as const

const ViewIcon = ({ icon: Icon }: { icon: ComponentType }) => (
  <motion.span variants={{ hover: { rotate: -10, scale: 1.15 }, press: { rotate: 0, scale: 0.82 } }} transition={WIGGLE} className="relative inline-flex">
    <Icon />
  </motion.span>
)

const Unseen = ({ className, children }: { className: string; children: ReactNode }) => (
  <motion.span
    initial={{ scale: 0 }}
    animate={{ scale: 1 }}
    exit={{ scale: 0 }}
    transition={{ type: 'spring', visualDuration: 0.35, bounce: 0.5 }}
    className={cx('bg-accent money rounded-full px-1.5 leading-4 font-semibold text-on-accent', className)}
  >
    {children}
  </motion.span>
)
