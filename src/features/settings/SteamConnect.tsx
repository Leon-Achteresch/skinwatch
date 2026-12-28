import { useQueryClient } from '@tanstack/react-query'
import { useId, useState } from 'react'
import type { SteamAccount } from '@/bindings/SteamAccount'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { Badge, MarketMark } from '@/components/ui/Display'
import { ErrorText, Rise, Spinner } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { usePlatform } from '@/lib/platform'
import { useCommand } from '@/lib/queries'

export function SteamConnect() {
  const { native } = usePlatform()
  const login = useCommand('steam_login')
  const cancel = useCommand('steam_cancel_login')
  const setProfile = useCommand('steam_set_profile')
  const [input, setInput] = useState('')
  const errorId = useId()
  const profile = input.trim()

  if (login.isPending) {
    return (
      <Rise className="flex w-full flex-col items-center gap-4 py-3">
        <MarketMark id="steam" name="Steam" className="size-10" />
        <p role="status" className="flex items-center gap-2.5 font-medium">
          <Spinner className="text-accent size-4" />
          Warte auf die Anmeldung im Browser
        </p>
        <Button
          autoFocus
          onClick={() => {
            login.reset()
            cancel.mutate(undefined)
          }}
        >
          Abbrechen
        </Button>
      </Rise>
    )
  }
  return (
    <div className="flex w-full flex-col gap-3">
      {native ? (
        <>
          <Button
            variant="primary"
            className="h-10 w-full"
            disabled={cancel.isPending || setProfile.isPending}
            onClick={() => {
              setProfile.reset()
              login.mutate(undefined)
            }}
          >
            <MarketMark id="steam" name="Steam" className="size-5" />
            Mit Steam anmelden
          </Button>
          {login.isError && (
            <ErrorText className="text-red-300">{errorMessage(login.error)}</ErrorText>
          )}
          <p className="text-soft text-center text-xs">Die App sieht dein Passwort nie und kann nicht handeln.</p>
          <div className="text-dim flex items-center gap-3 text-xs before:h-px before:flex-1 before:bg-line after:h-px after:flex-1 after:bg-line">
            oder ohne Anmeldung
          </div>
        </>
      ) : (
        <p className="text-soft text-left">Hier reicht dein Profil-Link. Die Anmeldung mit Steam geht nur in der App.</p>
      )}
      <form
        className="flex gap-2 max-md:flex-col"
        onSubmit={(event) => {
          event.preventDefault()
          login.reset()
          if (profile) setProfile.mutate({ input: profile })
        }}
      >
        <TextInput
          aria-label="Profil-Link, Name oder SteamID64"
          placeholder="Profil-Link, Name oder SteamID64"
          value={input}
          onChange={(event) => {
            setInput(event.target.value)
            if (setProfile.isError) setProfile.reset()
          }}
          aria-invalid={setProfile.isError}
          aria-describedby={setProfile.isError ? errorId : undefined}
          className={setProfile.isError ? 'border-bad!' : undefined}
        />
        <Button type="submit" variant={native ? 'secondary' : 'primary'} busy={setProfile.isPending} disabled={!profile}>
          Verbinden
        </Button>
      </form>
      {setProfile.isError && (
        <ErrorText id={errorId} className="text-left text-red-300">
          {errorMessage(setProfile.error)}
        </ErrorText>
      )}
    </div>
  )
}

export function SteamAccountRow({ account }: { account: SteamAccount }) {
  const client = useQueryClient()
  const logout = useCommand('steam_logout')
  const toast = useToast()
  return (
    <div className="flex min-h-14 items-center gap-3 px-4 py-2.5">
      <span className="bg-raised text-soft relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full font-semibold">
        {account.name.slice(0, 1).toUpperCase()}
        {account.avatarUrl && (
          <img
            key={account.avatarUrl}
            src={account.avatarUrl}
            alt=""
            draggable={false}
            onError={(event) => {
              event.currentTarget.hidden = true
            }}
            className="absolute inset-0 size-full object-cover"
          />
        )}
      </span>
      <div className="min-w-0 flex-1 text-left">
        <p className="flex items-center gap-2 max-md:flex-wrap max-md:gap-y-0.5">
          <span className="truncate font-medium" title={account.name}>
            {account.name}
          </span>
          <Badge>{account.verified ? 'Angemeldet' : 'Per Profil-Link'}</Badge>
        </p>
        <p className="text-dim money truncate font-mono text-[11px] select-text">{account.steamId}</p>
      </div>
      <Button
        busy={logout.isPending}
        onClick={() =>
          void logout.mutateAsync(undefined).then(
            () => client.removeQueries({ queryKey: ['inventory'] }),
            (error) => toast({ tone: 'error', text: `Nicht getrennt: ${errorMessage(error)}` }),
          )
        }
      >
        Trennen
      </Button>
    </div>
  )
}
