import { ArrowDown, ArrowLeft, ArrowLeftRight, Bell, BellRing, Bot, Boxes, Contrast, Crosshair, Download, Eye, EyeOff, Hammer, KeyRound, LayoutDashboard, LifeBuoy, type LucideIcon, PackageOpen, RefreshCw, Scale, Search, Settings2, Shirt, Sparkles, Store, Swords, UserRound } from 'lucide-react'
import { AnimatePresence, motion, useTransform } from 'motion/react'
import { type ComponentType, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { IconButton } from './components/ui/Button'
import { Kbd, StatusDot } from './components/ui/Display'
import { ActivePill, PAGE, Rise, Spin, Swap } from './components/ui/Motion'
import { AlertsView } from './features/alerts/AlertsView'
import { NotificationsPanel } from './features/alerts/NotificationsPanel'
import { CasesView } from './features/cases/CasesView'
import { HomeView } from './features/home/HomeView'
import { greeting } from './features/home/greeting'
import { InventoryView } from './features/inventory/InventoryView'
import { LoadoutView } from './features/loadout/LoadoutView'
import { useCopiedLists } from './features/login/useCopiedLists'
import { MarketsView } from './features/markets/MarketsView'
import { MatchesView } from './features/matches/MatchesView'
import { OfflineBar, OfflineState } from './features/offline/Offline'
import { Onboarding } from './features/onboarding/Onboarding'
import { PlanView } from './features/plan/PlanView'
import { AccountMenu } from './features/profile/AccountMenu'
import { Avatar } from './features/profile/Avatar'
import { ProfileView } from './features/profile/ProfileView'
import { useEarnBadges } from './features/profile/useEarnBadges'
import { type Me, useMe } from './features/profile/useMe'
import { type Action, SearchPalette } from './features/search/SearchPalette'
import { SettingsView } from './features/settings/SettingsView'
import { RestartButton } from './features/settings/Updates'
import { SkinPage } from './features/skin/SkinPage'
import { LookRenderer } from './features/suggestions/LookRenderer'
import { SuggestionsView } from './features/suggestions/SuggestionsView'
import { useNewLooks } from './features/suggestions/useNewLooks'
import { TradeUpsView } from './features/tradeups/TradeUpsView'
import { TryOnView } from './features/tryon/TryOnView'
import { errorCode, on } from './lib/api'
import { cx } from './lib/cx'
import { formatAgo, splitName } from './lib/format'
import { workOffline } from './lib/install'
import { useMedia } from './lib/media'
import { useViewInHistory } from './lib/navigation'
import { shortcut, usePlatform } from './lib/platform'
import { setPrivate, usePrivate } from './lib/privacy'
import { PULL_DISTANCE, usePull } from './lib/pull'
import { useAppState, useFreshInventory, useLiveUpdates } from './lib/queries'
import { useRefreshPrices } from './lib/refresh'
import { setTheme, useTheme } from './lib/theme'

export type View = 'home' | 'inventory' | 'plan' | 'tradeups' | 'cases' | 'alerts' | 'markets' | 'loadout' | 'tryon' | 'suggestions' | 'matches' | 'profile' | 'settings'
export type SettingsSection = 'account' | 'security' | 'steam' | 'ai' | 'notifications' | 'look' | 'app' | 'data' | 'help' | 'operator'
export type AlertTab = 'goals' | 'bargains' | 'locks'

export interface ViewProps {
  openItem: (name: string) => void
  openSearch: () => void
  goTo: (view: View, place?: SettingsSection | AlertTab | number) => void
  section?: SettingsSection
  tab?: AlertTab
  look?: number
  visit?: number
  covered?: boolean
}

const VIEWS: { id: View; label: string; words?: string; icon: LucideIcon; component: ComponentType<ViewProps> }[] = [
  { id: 'home', label: 'Dashboard', words: 'Start Übersicht', icon: LayoutDashboard, component: HomeView },
  { id: 'inventory', label: 'Inventar', words: 'Depot Gewinn verkaufen', icon: Boxes, component: InventoryView },
  { id: 'plan', label: 'Tauschplan', words: 'Kaufen verkaufen Beobachtungsliste', icon: Scale, component: PlanView },
  { id: 'tradeups', label: 'Trade-Ups', words: 'Tradeup Vertrag bauen Contract', icon: Hammer, component: TradeUpsView },
  { id: 'cases', label: 'Kisten', words: 'Cases Rendite ROI öffnen Schlüssel', icon: PackageOpen, component: CasesView },
  { id: 'alerts', label: 'Alarme', words: 'Ziele Schnäppchen Sperren', icon: Bell, component: AlertsView },
  { id: 'markets', label: 'Marktplätze', words: 'Gebühren Seiten', icon: Store, component: MarketsView },
  { id: 'loadout', label: 'Loadout', words: 'Ausrüstung bauen', icon: Crosshair, component: LoadoutView },
  { id: 'tryon', label: 'Anprobe', words: '3D ansehen', icon: Shirt, component: TryOnView },
  { id: 'suggestions', label: 'Vorschläge', words: 'KI Look Idee bewerten Handschuhe passend', icon: Sparkles, component: SuggestionsView },
  { id: 'matches', label: 'Matches', words: 'Demo Training Statistik Leetify 3D Trainer Profis besser werden', icon: Swords, component: MatchesView },
  { id: 'profile', label: 'Profil', words: 'Abzeichen Vitrine Name Bild', icon: UserRound, component: ProfileView },
  { id: 'settings', label: 'Einstellungen', icon: Settings2, component: SettingsView },
]

const TITLE = document.title
const VIEW_IDS = VIEWS.map(({ id }) => id)
const KEYS = VIEW_IDS.slice(0, 9)
const keyOf = (id: View) => (id === 'settings' ? ',' : KEYS.includes(id) ? String(KEYS.indexOf(id) + 1) : null)
const TRADING: View[] = ['plan', 'tradeups', 'cases', 'alerts', 'markets']
const GEAR: View[] = ['loadout', 'tryon', 'suggestions']
const SIDEBAR: { title?: string; views: View[] }[] = [{ views: ['home', 'inventory'] }, { title: 'Handeln', views: TRADING }, { title: 'Ausrüstung', views: GEAR }, { title: 'Spielen', views: ['matches'] }]
const TABS: { label: string; icon: LucideIcon; views: View[] }[] = [
  { label: 'Start', icon: LayoutDashboard, views: ['home'] },
  { label: 'Inventar', icon: Boxes, views: ['inventory'] },
  { label: 'Handeln', icon: ArrowLeftRight, views: TRADING },
  { label: 'Ausrüstung', icon: Crosshair, views: GEAR },
  { label: 'Matches', icon: Swords, views: ['matches'] },
  { label: 'Profil', icon: UserRound, views: ['profile', 'settings'] },
]
const viewOf = (id: View) => VIEWS.find((view) => view.id === id)!

function takeLinkedItem(): string | null {
  const query = new URLSearchParams(location.search)
  const item = query.get('item')
  if (item === null) return null
  query.delete('item')
  history.replaceState(history.state, '', `${location.pathname}${query.size ? `?${query}` : ''}${location.hash}`)
  return item || null
}

export function App() {
  const [viewId, setViewInHistory] = useViewInHistory(VIEW_IDS, 'home')
  const [place, setPlace] = useState<{ view?: View; name?: SettingsSection | AlertTab | number; visit: number }>({ visit: 0 })
  const [skin, setSkin] = useState<{ name: string; id: number } | null>(null)
  const [searching, setSearching] = useState(false)
  const [notified, setNotified] = useState(false)
  const main = useRef<HTMLElement>(null)
  const keepMain = useCallback((node: HTMLElement | null) => {
    if (node) main.current = node
  }, [])
  const state = useAppState()
  const [walk, setWalk] = useState({ at: viewId, by: 0 })
  if (walk.at !== viewId) setWalk({ at: viewId, by: Math.sign(VIEW_IDS.indexOf(viewId) - VIEW_IDS.indexOf(walk.at)) })
  const isCompact = useMedia('(max-width: 767.98px)')
  const me = useMe()
  const { refresh: refreshPrices } = useRefreshPrices()
  const { online } = usePlatform()
  useLiveUpdates()
  useCopiedLists()
  useFreshInventory(online && !!state.data?.account)

  const spot = place.view === viewId ? place.name : undefined
  const closeOverlays = useCallback(() => {
    setNotified(false)
    setSearching(false)
  }, [])
  const openItem = useCallback(
    (name: string) => {
      closeOverlays()
      setSkin((current) => ({ name, id: (current?.id ?? 0) + 1 }))
    },
    [closeOverlays],
  )
  const closeItem = () => setSkin(null)
  const goTo = useCallback<ViewProps['goTo']>(
    (id, name) => {
      closeOverlays()
      setSkin(null)
      setPlace(({ visit }) => ({ view: id, name, visit: visit + 1 }))
      setViewInHistory(id)
    },
    [closeOverlays, setViewInHistory],
  )
  const waiting = useNewLooks((id) => goTo('suggestions', id))
  useEarnBadges(goTo, !!state.data?.settings.onboardingDone)
  const theme = useTheme()
  const hides = usePrivate()
  const actions = useMemo<Action[]>(
    () => [
      ...VIEWS.map(({ id, label, words, icon }) => ({ label, words, icon, hint: keyOf(id) && <Kbd>{shortcut(keyOf(id)!)}</Kbd>, run: () => goTo(id) })),
      { label: 'Preise aktualisieren', words: 'neu laden', icon: RefreshCw, hint: <Kbd>{shortcut('R')}</Kbd>, run: refreshPrices },
      { label: theme === 'light' ? 'Dunkel anzeigen' : 'Hell anzeigen', words: 'Aussehen Theme Modus hell dunkel', icon: Contrast, run: () => setTheme(theme === 'light' ? 'dark' : 'light') },
      { label: hides ? 'Depotwert anzeigen' : 'Depotwert verbergen', words: 'Beträge Geld ausblenden privat', icon: hides ? Eye : EyeOff, run: () => setPrivate(!hides) },
      { label: 'Passwort und Sicherheit', words: 'Geräte Code Konto', icon: KeyRound, run: () => goTo('settings', 'security') },
      { label: 'KI verbinden', words: 'MCP Claude Codex Cursor Schlüssel', icon: Bot, run: () => goTo('settings', 'ai') },
      { label: 'Mitteilungen einstellen', words: 'Benachrichtigungen Push', icon: BellRing, run: () => goTo('settings', 'notifications') },
      { label: 'Daten exportieren', words: 'Konto löschen Datenschutz Export', icon: Download, run: () => goTo('settings', 'data') },
      { label: 'Hilfe', words: 'Fragen Tastenkürzel Fehler melden', icon: LifeBuoy, run: () => goTo('settings', 'help') },
    ],
    [goTo, refreshPrices, theme, hides],
  )

  useEffect(() => {
    const linked = takeLinkedItem()
    if (linked) openItem(linked)
    window.addEventListener('popstate', takeLinkedItem)
    const subscriptions = [
      on('open-item', (name) => {
        if (name) openItem(name)
      }),
      on('open-view', (path) => {
        const [id, name] = path.split('/') as [View, SettingsSection | AlertTab | undefined]
        if (VIEW_IDS.includes(id)) goTo(id, name)
      }),
    ]
    return () => {
      window.removeEventListener('popstate', takeLinkedItem)
      for (const subscription of subscriptions) void subscription.then((stop) => stop())
    }
  }, [openItem, goTo])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      const view = KEYS[Number(event.key) - 1]
      if (event.key === 'k') setSearching(true)
      else if (event.key === 'r') refreshPrices()
      else if (event.key === ',') goTo('settings')
      else if (view) goTo(view)
      else return
      event.preventDefault()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [refreshPrices, goTo])

  const data = state.data
  const isKnown = !!data
  useEffect(() => {
    if (isKnown) void workOffline().catch(() => undefined)
  }, [isKnown])
  const unseen = data?.unseenAlerts ?? 0
  const { component: Current, label } = viewOf(viewId)
  useEffect(() => {
    document.title = `${unseen ? `(${unseen}) ` : ''}${label} · Skinwatch`
    void (unseen ? navigator.setAppBadge?.(unseen) : navigator.clearAppBadge?.())?.catch(() => undefined)
  }, [unseen, label])
  useEffect(
    () => () => {
      document.title = TITLE
      void navigator.clearAppBadge?.().catch(() => undefined)
    },
    [],
  )

  if (data && !data.settings.onboardingDone) return <Onboarding state={data} />

  const active = data?.markets.filter((market) => market.enabled && market.health !== 'linkOnly') ?? []
  const working = active.filter((market) => market.health === 'ok').length
  const unreachable = !data && errorCode(state.error) === 'offline'
  const refreshing = online && data?.refreshing
  const freshness = unreachable ? 'Keine Verbindung' : data?.lastRefreshAt ? `Preise ${formatAgo(data.lastRefreshAt)}` : 'Noch keine Preise'
  const back = viewId !== 'settings' ? undefined : spot ? 'settings' : 'profile'
  const tab = TABS.find(({ views }) => views.includes(viewId))!
  const siblings = tab.views === TRADING || tab.views === GEAR ? tab.views : []
  const greets = viewId === 'home' && !skin
  const direction = isCompact ? { x: walk.by } : { y: walk.by }
  const choose = (id: View) => {
    if (id === viewId && !skin && !spot) main.current?.scrollTo({ top: 0, behavior: 'smooth' })
    else goTo(id)
  }

  return (
    <div className="flex h-full flex-col md:grid md:grid-cols-[220px_1fr] md:pt-[env(safe-area-inset-top)]">
      <aside className="border-line bg-sidebar relative z-30 hidden min-h-0 flex-col border-r px-2 pb-2 md:flex">
        <div data-tauri-drag-region className="h-11 shrink-0" />
        <motion.button
          type="button"
          onClick={() => setSearching(true)}
          whileTap={{ scale: 0.98 }}
          className="border-line bg-surface text-dim hover:text-ink mb-3 flex h-8 shrink-0 items-center gap-2 rounded-lg border px-2.5 touch:h-11"
        >
          <Search className="size-3.5" aria-hidden />
          <span className="flex-1 text-left">Skin suchen</span>
          <Kbd>{shortcut('K')}</Kbd>
        </motion.button>
        <nav aria-label="Hauptnavigation" className="min-h-0 flex-1 space-y-4 overflow-y-auto">
          {SIDEBAR.map(({ title, views }) => (
            <div key={title ?? ''} className="space-y-0.5">
              {title && <p className="label-mono px-2.5 pb-1">{title}</p>}
              {views.map(viewOf).map(({ id, label: text, icon: Icon }) => (
                <motion.button
                  key={id}
                  type="button"
                  aria-current={id === viewId ? 'page' : undefined}
                  onClick={() => choose(id)}
                  whileHover="hover"
                  whileTap="press"
                  className={cx(
                    'relative flex h-8 w-full items-center gap-2.5 rounded-lg px-2.5 font-medium touch:h-11 [&_svg]:size-4',
                    id === viewId ? 'text-ink' : 'text-soft hover:bg-surface hover:text-ink',
                  )}
                >
                  {id === viewId && <ActivePill id="sidebar" value={viewId} radius={8} />}
                  <ViewIcon>
                    <Icon />
                  </ViewIcon>
                  <span className="relative flex-1 text-left">{text}</span>
                  {id === 'suggestions' && waiting > 0 && <Waiting count={waiting} />}
                </motion.button>
              ))}
            </div>
          ))}
        </nav>
        <RestartButton className="mt-2 w-full" />
        <button type="button" onClick={() => goTo('markets')} className="hover:bg-surface my-1 shrink-0 rounded-lg px-2.5 py-1.5 text-left">
          <span className="flex items-center gap-2">
            <StatusDot tone={!online || unreachable ? 'bad' : refreshing ? 'busy' : working === active.length ? 'good' : 'warn'} />
            <span className="money">{!online || unreachable ? 'Offline' : `${working} von ${active.length} Seiten live`}</span>
          </span>
          <span className="text-dim block pl-3.5 text-[11px] leading-4">{freshness}</span>
        </button>
        <AccountMenu goTo={goTo} active={viewId === 'profile' || viewId === 'settings'} />
      </aside>
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header
          data-tauri-drag-region
          className="border-line flex h-12 shrink-0 items-center gap-2 border-b px-5 max-md:h-auto max-md:gap-0 max-md:pt-[calc(0.375rem+env(safe-area-inset-top))] max-md:pr-2 max-md:pb-1.5 max-md:pl-4"
        >
          {back && !skin && (
            <IconButton label="Zurück" className="-ml-2.5 md:hidden" onClick={() => goTo(back)}>
              <ArrowLeft />
            </IconButton>
          )}
          {greets && <MobileGreeting me={me} onClick={() => goTo('profile')} />}
          <div className={cx('min-w-0 flex-1', greets && 'max-md:sr-only')}>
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
              <h1 className="text-sm font-semibold tracking-tight max-md:text-lg">
                <Swap value={label}>{label}</Swap>
              </h1>
            )}
            <p className={cx('text-dim flex items-center gap-1.5 text-[11px] leading-4 md:hidden', skin && 'hidden')}>
              <StatusDot tone={!online || unreachable ? 'bad' : refreshing ? 'busy' : 'good'} />
              {freshness}
            </p>
          </div>
          <IconButton label="Skin suchen" className="md:hidden" onClick={() => setSearching(true)}>
            <Search />
          </IconButton>
          <IconButton label="Preise aktualisieren" disabled={refreshing} className="touch:max-md:hidden" onClick={refreshPrices}>
            <Spin active={refreshing}>
              <RefreshCw />
            </Spin>
          </IconButton>
          <IconButton label={unseen ? `Mitteilungen, ${unseen} neu` : 'Mitteilungen'} className="relative" onClick={() => setNotified(true)}>
            <motion.span className="flex" key={unseen} animate={unseen ? { rotate: [0, -16, 13, -8, 0] } : undefined} transition={{ duration: 0.6 }}>
              <Bell />
            </motion.span>
            <AnimatePresence>{unseen > 0 && <Unseen count={unseen} />}</AnimatePresence>
          </IconButton>
        </header>
        {siblings.length > 0 && !skin && (
          <nav aria-label={tab.label} className="scroll-row border-line flex shrink-0 gap-1 border-b px-3 py-1.5 md:hidden">
            {siblings.map(viewOf).map(({ id, label: text }) => (
              <button
                key={id}
                type="button"
                aria-current={id === viewId ? 'page' : undefined}
                onClick={() => choose(id)}
                className={cx('relative h-9 shrink-0 rounded-full px-3.5 text-xs font-medium touch:h-10', id === viewId ? 'text-ink' : 'text-dim')}
              >
                {id === viewId && <ActivePill id="siblings" value={viewId} />}
                <span className="relative">{text}</span>
                {id === 'suggestions' && waiting > 0 && <span aria-hidden className="bg-accent absolute top-1.5 right-1.5 size-1.5 rounded-full" />}
              </button>
            ))}
          </nav>
        )}
        {!unreachable && <OfflineBar />}
        <div className="relative grid min-h-0 flex-1 grid-cols-1 grid-rows-1 overflow-hidden">
          <PullArea busy={refreshing} onPull={refreshPrices}>
            {(handlers) => (
              <AnimatePresence initial={false} custom={direction}>
                <motion.main
                  ref={keepMain}
                  key={typeof spot === 'string' ? `${viewId}-${place.visit}` : viewId}
                  layoutScroll
                  inert={skin !== null}
                  custom={direction}
                  variants={PAGE}
                  initial="from"
                  animate="here"
                  exit="gone"
                  className="isolate min-h-0 overflow-y-auto overscroll-none [grid-area:1/1]"
                  {...handlers}
                >
                  {unreachable && viewId !== 'settings' ? (
                    <OfflineState />
                  ) : (
                    <Current
                      openItem={openItem}
                      openSearch={() => setSearching(true)}
                      goTo={goTo}
                      section={viewId === 'settings' ? (spot as SettingsSection) : undefined}
                      tab={viewId === 'alerts' ? (spot as AlertTab) : undefined}
                      look={typeof spot === 'number' ? spot : undefined}
                      visit={place.visit}
                      covered={skin !== null}
                    />
                  )}
                </motion.main>
              </AnimatePresence>
            )}
          </PullArea>
          <AnimatePresence>{skin && <SkinPage key={skin.id} name={skin.name} onClose={closeItem} onShowPlan={() => goTo('plan')} />}</AnimatePresence>
        </div>
      </div>
      <nav
        aria-label="Hauptnavigation"
        className="touch:typing:hidden shrink-0 px-3 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] max-[359px]:px-1.5 md:hidden"
      >
        <div className="border-line bg-surface grid grid-cols-6 rounded-full border p-1 max-[359px]:px-0.5">
          {TABS.map(({ label: text, icon: Icon, views }) => {
            const isActive = views === tab.views
            return (
              <motion.button
                key={text}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => choose(isActive && siblings.length ? viewId : views[0]!)}
                whileTap="press"
                className={cx(
                  'relative flex h-12 min-w-0 flex-col items-center justify-center gap-0.5 rounded-full text-[10px] leading-3 font-medium tracking-tight max-[359px]:text-[9.5px] [&_svg]:size-5',
                  isActive ? 'text-ink [&_svg]:text-accent' : 'text-soft',
                )}
              >
                {isActive && <ActivePill id="tabs" value={tab.label} />}
                <ViewIcon>
                  {text === 'Profil' ? (
                    <Avatar
                      name={me.name}
                      picture={me.picture}
                      isSkin={me.isSkin}
                      glow={me.profile?.favorite?.rarityColor}
                      className={cx('size-5! ring-2', isActive ? 'ring-accent' : 'ring-transparent')}
                    />
                  ) : (
                    <Icon />
                  )}
                </ViewIcon>
                <span className="relative">{text}</span>
              </motion.button>
            )
          })}
        </div>
      </nav>
      <LookRenderer />
      <SearchPalette actions={actions} open={searching} onClose={() => setSearching(false)} openItem={openItem} />
      <NotificationsPanel
        open={notified}
        onClose={() => setNotified(false)}
        openItem={openItem}
        openSearch={() => setSearching(true)}
        goTo={goTo}
      />
    </div>
  )
}

const Waiting = ({ count }: { count: number }) => (
  <motion.span
    key={count}
    role="img"
    aria-label={`${count} noch nicht bewertet`}
    initial={{ scale: 0.3 }}
    animate={{ scale: 1 }}
    className="bg-accent text-on-accent money relative flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold"
  >
    {count}
  </motion.span>
)

const WIGGLE = { type: 'spring', visualDuration: 0.25, bounce: 0.5 } as const

const ViewIcon = ({ children }: { children: ReactNode }) => (
  <motion.span variants={{ hover: { rotate: -10, scale: 1.15 }, press: { rotate: 0, scale: 0.82 } }} transition={WIGGLE} className="relative inline-flex">
    {children}
  </motion.span>
)

const Unseen = ({ count }: { count: number }) => (
  <motion.span
    aria-hidden
    initial={{ scale: 0 }}
    animate={{ scale: 1 }}
    exit={{ scale: 0 }}
    transition={{ type: 'spring', visualDuration: 0.35, bounce: 0.5 }}
    className="bg-accent money absolute top-0 right-0 min-w-4 translate-x-1/4 -translate-y-1/4 rounded-full px-1 text-center text-[10px] leading-4 font-semibold text-on-accent touch:translate-x-0 touch:translate-y-0.5"
  >
    {count > 9 ? '9+' : count}
  </motion.span>
)

const MobileGreeting = ({ me, onClick }: { me: Me; onClick: () => void }) => (
  <motion.button type="button" aria-label="Dein Profil" onClick={onClick} whileTap={{ scale: 0.97 }} className="flex min-w-0 flex-1 items-center gap-2.5 text-left md:hidden">
    <Avatar name={me.name} picture={me.picture} isSkin={me.isSkin} glow={me.profile?.favorite?.rarityColor} className="size-10" />
    <span className="min-w-0">
      <span className="text-dim block text-[11px] leading-4">{greeting()}</span>
      <span className="block truncate text-base leading-5 font-semibold tracking-tight">{me.name}</span>
    </span>
  </motion.button>
)

function PullArea({ busy, onPull, children }: {
  busy: boolean | undefined
  onPull: () => void
  children: (handlers: ReturnType<typeof usePull>['handlers']) => ReactNode
}) {
  const { pull, handlers } = usePull(onPull)
  const y = useTransform(pull, (distance) => distance - 44)
  const opacity = useTransform(pull, [12, 40], [0, 1])
  const rotate = useTransform(pull, [PULL_DISTANCE - 14, PULL_DISTANCE], [0, 180])
  return (
    <>
      <motion.span
        aria-hidden
        style={{ y, opacity }}
        className="border-line bg-raised text-accent pointer-events-none absolute top-0 left-1/2 z-10 -ml-4.5 flex size-9 items-center justify-center rounded-full border shadow-lg shadow-black/20"
      >
        <Spin active={busy}>
          {busy ? (
            <RefreshCw className="size-4" />
          ) : (
            <motion.span style={{ rotate }} className="flex">
              <ArrowDown className="size-4" />
            </motion.span>
          )}
        </Spin>
      </motion.span>
      {children(handlers)}
    </>
  )
}
