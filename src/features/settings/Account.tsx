import { Laptop, QrCode, Smartphone, Trash2, UserRound } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { ListRow } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { type Device, errorMessage } from '@/lib/api'
import { formatAgo, formatSince } from '@/lib/format'
import { usePlatform } from '@/lib/platform'
import { useAccount, useCommand } from '@/lib/queries'
import { Row } from './Row'
import { SignOutDialog } from './SignOutDialog'

export function Account() {
  const { desktop, offlineSince } = usePlatform()
  const { data } = useAccount()
  const others = data?.devices.filter(({ current }) => !current) ?? []
  return (
    <>
      <Row
        icon={UserRound}
        label={data?.email ?? 'Dein Konto'}
        hint={offlineSince === null ? 'Angemeldet' : `Nicht erreichbar ${formatSince(offlineSince)}`}
      >
        <SignOut />
      </Row>
      {others.length > 0 && (
        <ul aria-label="Andere angemeldete Geräte" className="divide-line divide-y">
          <AnimatePresence initial={false}>
            {others.map((device) => (
              <DeviceRow key={device.id} device={device} />
            ))}
          </AnimatePresence>
        </ul>
      )}
      {desktop && data && <PhoneHint url={data.url} />}
    </>
  )
}

function SignOut() {
  const [confirming, setConfirming] = useState(false)
  return (
    <>
      <Button onClick={() => setConfirming(true)}>Abmelden</Button>
      <SignOutDialog open={confirming} onClose={() => setConfirming(false)} />
    </>
  )
}

function DeviceRow({ device: { id, name, lastSeenAt } }: { device: Device }) {
  const remove = useCommand('remove_device')
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  return (
    <ListRow>
      <Row icon={/iphone|ipad|android/i.test(name) ? Smartphone : Laptop} label={name} hint={confirming ? 'Muss sich danach neu anmelden.' : `Zuletzt aktiv: ${formatAgo(lastSeenAt)}`}>
        {confirming ? (
          <div className="flex gap-2">
            <Button autoFocus variant="ghost" onClick={() => setConfirming(false)}>
              Abbrechen
            </Button>
            <Button
              variant="danger"
              busy={remove.isPending}
              onClick={() =>
                remove.mutate(
                  { id },
                  {
                    onSuccess: () => toast({ tone: 'info', text: `${name} ist abgemeldet` }),
                    onError: (error) => toast({ tone: 'error', text: `Nicht abgemeldet: ${errorMessage(error)}` }),
                  },
                )
              }
            >
              Abmelden
            </Button>
          </div>
        ) : (
          <IconButton label={`${name} abmelden`} onClick={() => setConfirming(true)}>
            <Trash2 />
          </IconButton>
        )}
      </Row>
    </ListRow>
  )
}

function PhoneHint({ url }: { url: string }) {
  const toast = useToast()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      toast({ tone: 'info', text: 'Adresse kopiert' })
    } catch {
      toast({ tone: 'error', text: 'Nicht kopiert. Tipp die Adresse am Handy selbst ein.' })
    }
  }
  return (
    <Row icon={QrCode} label="Am Handy öffnen" hint={`Öffne ${url.replace(/^https?:\/\//, '')} und melde dich an`}>
      <Button onClick={() => void copy()}>Adresse kopieren</Button>
    </Row>
  )
}
