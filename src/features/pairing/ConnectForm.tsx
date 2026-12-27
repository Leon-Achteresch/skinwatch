import { useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { errorCode, errorMessage } from '@/lib/api'
import { setConnection, usePlatform } from '@/lib/platform'
import { useCommand } from '@/lib/queries'
import { PairingError } from './PairingPage'
import { guessDeviceName, serverOf } from './pairingCode'

export function ConnectForm({ initialLink, onConnected }: { initialLink: string; onConnected: () => void }) {
  const client = useQueryClient()
  const { desktop } = usePlatform()
  const [typed, setTyped] = useState(initialLink)
  const [name, setName] = useState(guessDeviceName)
  const linkId = useId()
  const hintId = useId()
  const nameId = useId()
  const errorId = useId()
  const connect = useCommand('connection_open')
  const link = typed.trim()
  const deviceName = name.trim()
  const server = serverOf(link)
  const expired = errorCode(connect.error) === 'invalid_code'
  const restarting = connect.isSuccess && desktop

  return (
    <form
      className="flex flex-1 flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        if (!link || !deviceName) return
        connect.mutate({ link, deviceName }, {
          onSuccess: (status) => {
            if (desktop) return
            void client.resetQueries()
            setConnection({ ...status, online: true })
            onConnected()
          },
        })
      }}
    >
      {connect.isError && (
        <PairingError
          id={errorId}
          title={expired ? 'Der Link ist abgelaufen oder schon benutzt.' : errorMessage(connect.error)}
          text={expired ? 'Hol dir einen neuen und füg ihn hier ein.' : undefined}
        />
      )}
      <div>
        <label htmlFor={linkId} className="mb-1.5 block font-medium">
          Link vom Server
        </label>
        <TextInput
          id={linkId}
          value={typed}
          onChange={(event) => {
            setTyped(event.target.value)
            if (connect.isError) connect.reset()
          }}
          placeholder="https://…/#pair=…"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          enterKeyHint="go"
          aria-invalid={connect.isError}
          aria-describedby={connect.isError ? `${errorId} ${hintId}` : hintId}
          className="font-mono"
        />
        <p id={hintId} className="text-soft mt-1.5 min-h-10 text-xs leading-5">
          {server ? (
            <>
              Verbindet dich mit <span className="text-ink font-medium break-all">{server}</span>
            </>
          ) : (
            'Du bekommst ihn auf einem verbundenen Gerät unter Einstellungen, Geräte. Den ersten zeigt der Server selbst.'
          )}
        </p>
      </div>
      <div>
        <label htmlFor={nameId} className="mb-1.5 block font-medium">
          Name für dieses Gerät
        </label>
        <TextInput id={nameId} value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
      </div>
      <Button
        type="submit"
        variant="primary"
        busy={connect.isPending || restarting}
        disabled={!link || !deviceName}
        className="mt-auto h-10 w-full touch:h-12 touch:text-[15px]"
      >
        {restarting ? 'Skinwatch startet neu' : desktop ? 'Verbinden und neu starten' : 'Verbinden'}
      </Button>
    </form>
  )
}
