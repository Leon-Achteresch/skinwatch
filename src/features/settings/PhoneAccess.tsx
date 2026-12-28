import { Check, Copy, Trash2 } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { Badge, Skeleton } from '@/components/ui/Display'
import { ErrorText, ListRow, Reveal } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { formatAgo } from '@/lib/format'
import type { PhoneDevice, PhonePairing } from '@/lib/phone'
import { usePlatform } from '@/lib/platform'
import { useCommand, usePhone } from '@/lib/queries'
import { Row } from './Row'

export function PhoneAccess() {
  const { local, desktop } = usePlatform()
  const [knownIds, setKnownIds] = useState<string[]>([])
  const pair = useCommand('phone_create_pairing')
  const setEnabled = useCommand('phone_set_enabled')
  const phone = usePhone(pair.data, knownIds)
  const toast = useToast()

  if (phone.isPending) return <Skeleton className="m-4 h-12" />
  if (!phone.data) {
    return (
      <div role="alert" className="flex items-center justify-between gap-4 p-4">
        <p>{errorMessage(phone.error)}</p>
        <Button busy={phone.isFetching} onClick={() => void phone.refetch()}>
          Erneut versuchen
        </Button>
      </div>
    )
  }

  const { url, devices } = phone.data
  const enabled = setEnabled.isPending ? setEnabled.variables.enabled : phone.data.enabled
  const added = pair.data && devices.find(({ id }) => !knownIds.includes(id))
  const showCode = () => {
    setKnownIds(devices.map(({ id }) => id))
    pair.mutate(undefined, {
      onError: (error) => toast({ tone: 'error', text: `Kein Code: ${errorMessage(error)}` }),
    })
  }
  const change = (next: boolean) => {
    pair.reset()
    setEnabled.mutate(
      { enabled: next },
      {
        onSuccess: (status) => {
          if (status.enabled && status.url && !status.devices.length) showCode()
        },
        onError: (error) => toast({ tone: 'error', text: `Nicht gespeichert: ${errorMessage(error)}` }),
      },
    )
  }

  const addLabel = local
    ? devices.length
      ? 'Weiteres Handy verbinden'
      : 'QR-Code zeigen'
    : desktop
      ? 'iPhone hinzufügen'
      : 'Gerät hinzufügen'

  return (
    <>
      {local && (
        <Row label="Handy verbinden" hint="Skinwatch im Browser auf dem Handy">
          <Toggle label="Handy verbinden" checked={enabled} disabled={setEnabled.isPending} onChange={change} />
        </Row>
      )}
      {devices.length > 0 && (
        <ul aria-label="Verbundene Geräte" className="divide-line divide-y">
          <AnimatePresence initial={false}>
            {devices.map((device) => (
              <DeviceRow key={device.id} device={device} />
            ))}
          </AnimatePresence>
        </ul>
      )}
      <Reveal show={enabled && !setEnabled.isPending}>
        <div className="p-4">
          {local && !url ? (
            <ErrorText className="text-warn">Kein WLAN gefunden. Verbinde diesen Computer mit deinem WLAN.</ErrorText>
          ) : pair.data && !added ? (
            <PairingCode pairing={pair.data} busy={pair.isPending} onRenew={showCode} />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <Button variant={local && !devices.length ? 'primary' : 'secondary'} busy={pair.isPending} onClick={showCode}>
                {addLabel}
              </Button>
              <p role="status" className="text-accent flex items-center gap-1.5">
                {added && (
                  <>
                    <Check className="size-4" aria-hidden />
                    {added.name} ist verbunden
                  </>
                )}
              </p>
            </div>
          )}
        </div>
      </Reveal>
      {local && (
        <p className="text-soft px-4 py-3 text-xs">
          Geht nur in deinem eigenen WLAN und wenn dieser Computer an ist. Die Verbindung im Heimnetz ist nicht verschlüsselt.
        </p>
      )}
    </>
  )
}

function PairingCode({ pairing, busy, onRenew }: { pairing: PhonePairing; busy: boolean; onRenew: () => void }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [])
  const toast = useToast()
  const copy = () =>
    void navigator.clipboard.writeText(pairing.url).then(
      () => toast({ tone: 'info', text: 'Link kopiert' }),
      () => toast({ tone: 'error', text: 'Nicht kopiert. Markier den Link und kopiere ihn selbst.' }),
    )
  const seconds = Math.max(0, Math.ceil((pairing.expiresAt - now) / 1_000))

  if (!seconds) {
    return (
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="primary" busy={busy} onClick={onRenew}>
          Neuer Code
        </Button>
        <p role="status">Der Code ist abgelaufen.</p>
      </div>
    )
  }
  return (
    <div className="flex items-center gap-5 max-md:flex-col max-md:items-stretch">
      <motion.img
        key={pairing.url}
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        src={`data:image/svg+xml,${encodeURIComponent(pairing.qrSvg)}`}
        alt="QR-Code zum Verbinden"
        className="size-44 shrink-0 rounded-2xl bg-white p-2.5 max-md:mx-auto"
      />
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold">Scanne den Code mit der Handy-Kamera</p>
        <p className="text-soft mt-3">Oder nimm am anderen Gerät diesen Link:</p>
        <p className="font-mono text-xs break-all select-text">{pairing.url}</p>
        <div className="mt-3 flex items-center gap-3">
          {navigator.clipboard && (
            <Button onClick={copy}>
              <Copy className="size-3.5" aria-hidden />
              Link kopieren
            </Button>
          )}
          <p className="money text-dim text-xs">
            Noch {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')} Minuten gültig
          </p>
        </div>
      </div>
    </div>
  )
}

function DeviceRow({ device }: { device: PhoneDevice }) {
  const { native } = usePlatform()
  const revoke = useCommand('phone_revoke')
  const toast = useToast()
  const [confirming, setConfirming] = useState(false)
  return (
    <ListRow>
      <div className="flex min-h-14 items-center gap-3 py-2 pr-3 pl-4 max-md:flex-wrap">
        <div className="min-w-0 flex-1 max-md:basis-40">
          <p className="flex items-center gap-2">
            <span className="truncate font-medium" title={device.name}>
              {device.name}
            </span>
            {device.current && <Badge>Dieses Gerät</Badge>}
          </p>
          <p className="text-dim text-xs">
            {confirming ? 'Verliert sofort den Zugriff.' : `Zuletzt aktiv: ${formatAgo(device.lastSeenAt)}`}
          </p>
        </div>
        {confirming ? (
          <div className="flex gap-2">
            <Button autoFocus variant="ghost" onClick={() => setConfirming(false)}>
              Abbrechen
            </Button>
            <Button
              variant="danger"
              busy={revoke.isPending}
              onClick={() =>
                revoke.mutate(
                  { id: device.id },
                  {
                    onSuccess: () => toast({ tone: 'info', text: `${device.name} ist getrennt` }),
                    onError: (error) => toast({ tone: 'error', text: `Nicht getrennt: ${errorMessage(error)}` }),
                  },
                )
              }
            >
              Entfernen
            </Button>
          </div>
        ) : (
          !(native && device.current) && (
            <IconButton label={`${device.name} entfernen`} onClick={() => setConfirming(true)}>
              <Trash2 />
            </IconButton>
          )
        )}
      </div>
    </ListRow>
  )
}
