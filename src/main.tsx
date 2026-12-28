import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { MotionRoot } from './components/ui/Motion'
import { ToastProvider } from './components/ui/Overlay'
import { LoginGate } from './features/login/LoginGate'
import { LoginScreen } from './features/login/LoginScreen'
import { Popover, PopoverLogin } from './features/popover/Popover'
import { call } from './lib/api'
import { keepLastKnown, showLastKnown } from './lib/lastKnown'
import { getPlatform, host, setConnection } from './lib/platform'
import { createQueryClient } from './lib/queries'
import { followTheme } from './lib/theme'
import './styles.css'

followTheme()

if (host !== 'http') await call('connection_status').then(setConnection, () => undefined)

const isPopover = getPlatform().desktop && location.hash === '#popover'
const client = createQueryClient()
if (host === 'tauri') {
  showLastKnown(client)
  if (!isPopover) keepLastKnown(client)
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <MotionRoot>
        <ToastProvider>
          <LoginGate login={isPopover ? <PopoverLogin /> : <LoginScreen />}>{isPopover ? <Popover /> : <App />}</LoginGate>
        </ToastProvider>
      </MotionRoot>
    </QueryClientProvider>
  </StrictMode>,
)
