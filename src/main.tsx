import { QueryClientProvider } from '@tanstack/react-query'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionRoot } from './components/ui/Motion'
import { ToastProvider } from './components/ui/Overlay'
import { Entrance, loadLanding } from './features/landing/Entrance'
import { legalPage } from './features/legal/page'
import { LoginGate } from './features/login/LoginGate'
import { call } from './lib/api'
import { runsInstalled } from './lib/install'
import { keepLastKnown, showLastKnown } from './lib/lastKnown'
import { getPlatform, host, setConnection } from './lib/platform'
import { createQueryClient } from './lib/queries'
import { followTheme } from './lib/theme'
import './styles.css'

const SESSION_MS = 5_000
const OLD_PAGE_MS = 10_000

const loadApp = () => import('./App')
const App = lazy(() => loadApp().then(({ App }) => ({ default: App })))
const Popover = lazy(() => import('./features/popover/Popover').then(({ Popover }) => ({ default: Popover })))
const PopoverLogin = lazy(() => import('./features/popover/Popover').then(({ PopoverLogin }) => ({ default: PopoverLogin })))
const LegalPage = lazy(() => import('./features/legal/LegalPage'))

followTheme()
for (const type of ['dragover', 'drop']) window.addEventListener(type, (event) => (event as DragEvent).dataTransfer?.types.includes('Files') && event.preventDefault())
window.addEventListener('vite:preloadError', () => {
  if (performance.now() > OLD_PAGE_MS) location.reload()
})

if (host !== 'http') await call('connection_status').then(setConnection, () => undefined)

const isPopover = getPlatform().desktop && location.hash === '#popover'
const showsLanding = !getPlatform().native && !runsInstalled()
const page = legalPage(location.pathname)
const client = createQueryClient()
if (host !== 'mock' && !page) {
  showLastKnown(client)
  if (!isPopover) keepLastKnown(client)
  if (host === 'http' && !client.getQueryData(['state'])) await findSession()
}

async function findSession() {
  if (showsLanding) void loadLanding().catch(() => undefined)
  const answer = await fetch('/api/session', { signal: AbortSignal.timeout(SESSION_MS) }).catch(() => null)
  if (answer?.status === 401) setConnection({ device: 'browser', mode: 'none', online: true })
}

function Content() {
  if (page) return <LegalPage page={page} />
  if (isPopover) {
    return (
      <LoginGate login={<PopoverLogin />}>
        <Popover />
      </LoginGate>
    )
  }
  return (
    <LoginGate login={<Entrance landing={showsLanding} prepare={loadApp} />}>
      <App />
    </LoginGate>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <MotionRoot>
        <ToastProvider>
          <Suspense>
            <Content />
          </Suspense>
        </ToastProvider>
      </MotionRoot>
    </QueryClientProvider>
  </StrictMode>,
)
