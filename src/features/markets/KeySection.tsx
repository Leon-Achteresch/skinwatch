import { ExternalLink, KeyRound } from 'lucide-react'
import { type FormEvent, useId, useState } from 'react'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { errorMessage } from '@/lib/api'
import { ErrorText, Rise } from '@/components/ui/Motion'
import { usePlatform } from '@/lib/platform'
import { useCommand } from '@/lib/queries'

export function KeySection({ market }: { market: MarketStatus }) {
  const { home, local } = usePlatform()
  const { id, access, keyUrl, name } = market.info
  const inputId = useId()
  const [draft, setDraft] = useState('')
  const [confirming, setConfirming] = useState(false)
  const command = useCommand('set_market_key')
  const openUrl = useCommand('open_url')
  const error = command.error ?? openUrl.error
  const key = draft.trim()

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (key) command.mutate({ id, key }, { onSuccess: () => setDraft('') })
  }
  const remove = () => command.mutate({ id, key: null }, { onSuccess: () => setConfirming(false) })

  if (home) {
    return (
      <section aria-label="API-Schlüssel" className="flex flex-col gap-1 p-4">
        <h3 className="font-semibold">API-Schlüssel</h3>
        <p className="text-soft">{market.hasKey ? 'Schlüssel gespeichert.' : 'Noch kein Schlüssel.'} Ändern geht nur am Computer.</p>
      </section>
    )
  }

  return (
    <section aria-label="API-Schlüssel" className="flex flex-col gap-3 p-4">
      <h3 className="font-semibold">
        API-Schlüssel {access === 'optionalKey' && <span className="text-dim font-normal">(freiwillig)</span>}
      </h3>
      {market.hasKey ? (
        <Rise key={String(confirming)} className="flex min-h-8 items-center gap-2">
          <KeyRound className="text-good size-4 shrink-0" aria-hidden />
          <span role="status" className="flex-1">
            {confirming ? 'Wirklich löschen?' : 'Schlüssel gespeichert'}
          </span>
          {confirming ? (
            <>
              <Button variant="ghost" onClick={() => setConfirming(false)}>
                Abbrechen
              </Button>
              <Button variant="danger" busy={command.isPending} onClick={remove}>
                Ja, löschen
              </Button>
            </>
          ) : (
            <Button onClick={() => setConfirming(true)}>Löschen</Button>
          )}
        </Rise>
      ) : (
        <form onSubmit={save} className="flex flex-col gap-2">
          <label htmlFor={inputId} className="text-soft">
            {access === 'requiresKey' ? `Ohne Schlüssel gibt ${name} keine Preise heraus.` : `${name} läuft auch ohne Schlüssel.`}
          </label>
          <div className="flex gap-2">
            <TextInput
              id={inputId}
              type="password"
              autoComplete="new-password"
              placeholder="Schlüssel einfügen"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
            />
            <Button type="submit" variant="primary" disabled={!key} busy={command.isPending}>
              Speichern
            </Button>
          </div>
          {keyUrl && (
            <Button className="self-start" onClick={() => openUrl.mutate({ url: keyUrl })}>
              Schlüssel bei {name} holen
              <ExternalLink className="size-3.5" aria-hidden />
            </Button>
          )}
        </form>
      )}
      {error != null && (
        <ErrorText className="text-red-300">{errorMessage(error)}</ErrorText>
      )}
      <p className="text-dim text-xs">
        Gib den Steam-Web-API-Schlüssel deines Accounts nie auf fremden Seiten ein. Dieser Schlüssel hier bleibt{' '}
        {local ? 'im Schlüsselbund deines Systems' : 'auf deinem Server'}.
      </p>
    </section>
  )
}
