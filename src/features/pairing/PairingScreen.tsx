import { useMutation } from '@tanstack/react-query'
import { Smartphone } from 'lucide-react'
import { useId, useState } from 'react'
import { Button, buttonClass } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { errorCode, errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { pairDevice } from '@/lib/http'
import { usePlatform } from '@/lib/platform'
import { PairingError, PairingPage } from './PairingPage'
import { appLink, guessDeviceName, isApplePhone, readCode } from './pairingCode'

const STEPS = ['Öffne Skinwatch am Computer.', 'Geh auf Einstellungen und lass dir den QR-Code zeigen.', 'Scanne ihn mit der Kamera.']

export function PairingScreen({ initialCode, onLogin, onPaired }: {
  initialCode: string | null
  onLogin?: () => void
  onPaired: () => void
}) {
  const { serverName, home } = usePlatform()
  const [typed, setTyped] = useState('')
  const [name, setName] = useState(guessDeviceName)
  const codeId = useId()
  const nameId = useId()
  const errorId = useId()
  const pair = useMutation({
    mutationFn: ({ code, deviceName }: { code: string; deviceName: string }) => pairDevice(code, deviceName),
    networkMode: 'always',
    onSuccess: onPaired,
  })
  const rejected = errorCode(pair.error) === 'invalid_code'
  const scanned = rejected && pair.variables?.code === initialCode ? null : initialCode
  const code = typed ? readCode(typed) : scanned
  const deviceName = name.trim()
  const hasApp = scanned !== null && isApplePhone()
  const appFirst = hasApp && !home

  return (
    <PairingPage
      icon={<Smartphone />}
      title={scanned ? 'Dieses Gerät verbinden?' : 'Verbinde dieses Gerät'}
      text={
        scanned
          ? 'Dann siehst du hier dieselben Listen und Preise wie am Computer.'
          : `Die Preise und Listen kommen von ${serverName}.`
      }
    >
      <form
        className="flex flex-1 flex-col gap-6 md:flex-none"
        onSubmit={(event) => {
          event.preventDefault()
          if (code && deviceName) pair.mutate({ code, deviceName })
        }}
      >
        {pair.isError && (
          <PairingError
            id={errorId}
            title={rejected ? 'Der Code stimmt nicht oder ist abgelaufen.' : errorMessage(pair.error)}
            text={rejected ? 'Lass dir am Computer unter Einstellungen einen neuen zeigen.' : undefined}
          />
        )}
        {!scanned && (
          <>
            <ol className="border-line bg-surface divide-line divide-y rounded-2xl border">
              {STEPS.map((step, index) => (
                <li key={step} className="flex items-center gap-3 px-4 py-3">
                  <span aria-hidden className="border-line bg-raised money flex size-6 shrink-0 items-center justify-center rounded-full border text-xs">
                    {index + 1}
                  </span>
                  {step}
                </li>
              ))}
            </ol>
            <div>
              <label htmlFor={codeId} className="text-soft mb-1.5 block">
                Oder Code eintippen
              </label>
              <TextInput
                id={codeId}
                value={typed}
                onChange={(event) => setTyped(event.target.value)}
                placeholder="ABCD-EFGH-JKLM"
                autoCapitalize="characters"
                aria-invalid={rejected}
                aria-describedby={pair.isError ? errorId : undefined}
                className="bg-surface font-mono"
              />
            </div>
          </>
        )}
        <div>
          <label htmlFor={nameId} className="text-soft mb-1.5 block">
            Name für dieses Gerät
          </label>
          <TextInput
            id={nameId}
            value={name}
            maxLength={60}
            onChange={(event) => setName(event.target.value)}
            className="bg-surface"
          />
        </div>
        <div className={cx('mt-auto flex gap-3', appFirst ? 'flex-col-reverse' : 'flex-col')}>
          <Button
            type="submit"
            variant={appFirst ? 'secondary' : 'primary'}
            busy={pair.isPending}
            disabled={!code || !deviceName}
            className="h-12! w-full text-[15px]"
          >
            {hasApp ? 'Im Browser verbinden' : 'Verbinden'}
          </Button>
          {hasApp && (
            <a href={appLink(scanned)} className={buttonClass(appFirst ? 'primary' : 'secondary', 'h-12! w-full text-[15px]')}>
              In der App öffnen
            </a>
          )}
        </div>
        {onLogin && (
          <Button variant="ghost" className="-mt-4 h-10 w-full touch:h-12" onClick={onLogin}>
            Mit E-Mail anmelden
          </Button>
        )}
      </form>
    </PairingPage>
  )
}
