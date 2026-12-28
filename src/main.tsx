import { QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './App'
import { MotionRoot } from './components/ui/Motion'
import { ToastProvider } from './components/ui/Overlay'
import { PairingGate } from './features/pairing/PairingGate'
import { takePairingCode } from './features/pairing/pairingCode'
import { Popover } from './features/popover/Popover'
import { call } from './lib/api'
import { getPlatform, host, setConnection } from './lib/platform'
import { createQueryClient } from './lib/queries'
import './styles.css'

const pairingCode = takePairingCode()

if (host !== 'http') await call('connection_status').then(setConnection, () => undefined)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={createQueryClient()}>
      <MotionRoot>
        <ToastProvider>
          {getPlatform().desktop && location.hash === '#popover' ? (
            <Popover />
          ) : (
            <PairingGate initialCode={pairingCode}>
              <App />
            </PairingGate>
          )}
        </ToastProvider>
      </MotionRoot>
    </QueryClientProvider>
  </StrictMode>,
)
