import { Laptop, QrCode, Smartphone, Trash2, UserRound } from 'lucide-react'
import { AnimatePresence } from 'motion/react'
import { useState } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { ListRow } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { type Device, errorMessage } from '@/lib/api'
import { formatAgo, formatSince } from '@/lib/format'
import { setConnection, usePlatform } from '@/lib/platform'
import { belongsToOwner, useAccount, useAppState, useCommand } from '@/lib/queries'
import { Row } from './Row'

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
  const { device, desktop } = usePlatform()
  const isOwner = belongsToOwner(useAppState().data)
  const [confirming, setConfirming] = useState(false)
  const close = useCommand('connection_close')
  const toast = useToast()
  const signOut = () =>
    close.mutate(undefined, {
      onSuccess: setConnection,
      onError: (error) => toast({ tone: 'error', text: `Nicht abgemeldet: ${errorMessage(error)}` }),
    })
  return (
    <>
      <Button onClick={() => setConfirming(true)}>Abmelden</Button>
      <Dialog open={confirming} onClose={() => setConfirming(false)} label="Abmelden" className="w-[400px]">
        <DialogHeader title="Abmelden?" onClose={() => setConfirming(false)} />
        <div className="space-y-5 p-4">
          <p className="text-soft">
            Deine Listen bleiben in deinem Konto.
            {desktop && isOwner && ` Dieser ${device === 'mac' ? 'Mac' : 'Computer'} liefert dann keine Preise mehr.`}
          </p>
          <div className="flex justify-end gap-2 max-md:flex-col-reverse">
            <Button disabled={close.isPending} onClick={() => setConfirming(false)}>
              Abbrechen
            </Button>
            <Button variant="danger" busy={close.isPending} onClick={signOut}>
              Abmelden
            </Button>
          </div>
        </div>
      </Dialog>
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
