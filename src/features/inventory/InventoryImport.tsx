import { ExternalLink } from 'lucide-react'
import { type ReactNode, useId, useRef, useState } from 'react'
import { errorCode, errorMessage } from '@/lib/api'
import { Button } from '@/components/ui/Button'
import { Kbd } from '@/components/ui/Display'
import { ErrorText, Spinner } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { useMedia } from '@/lib/media'
import { shortcut, usePlatform } from '@/lib/platform'
import { useAppState, useCommand } from '@/lib/queries'
import { OwnInventoryButton } from './OwnInventoryButton'

const SHOWN_CHARACTERS = 200

export interface FirstPage {
  json: string
  hiddenCount: number
}

const hasMore = (json: string) => /"more_items"\s*:\s*(1|true)/.test(json)

function readProtected(text: string): 'some' | 'none' | 'wrong' {
  if (/"contextid"\s*:\s*"16"/.test(text)) return 'some'
  try {
    const page = JSON.parse(text) as { success?: unknown; assets?: unknown[] } | null
    if (page === null || (page.success && !page.assets?.length)) return 'none'
  } catch {
    return 'wrong'
  }
  return 'wrong'
}

export function InventoryImport({ first, onDone }: { first?: FirstPage | null; onDone: (page?: FirstPage) => void }) {
  const openInventory = useCommand('open_inventory_page')
  const openUrl = useCommand('open_url')
  const isProtected = !!first
  const openPage = isProtected ? openUrl : openInventory
  const steamId = useAppState().data?.account?.steamId
  const importInventory = useCommand('import_inventory')
  const field = useRef<HTMLTextAreaElement>(null)
  const [pasted, setPasted] = useState('')
  const errorId = useId()
  const [problem, setProblem] = useState('')
  const { desktop } = usePlatform()
  const hasKeyboard = !useMedia('(pointer: coarse)')
  const error = importInventory.error
  const hasError = !!problem || importInventory.isError
  const isInvalid = !problem && errorCode(error) === 'invalid_inventory'

  return (
    <div className="w-full">
      {desktop && !isProtected && (
        <div className="mb-4">
          <OwnInventoryButton className="w-full" onDone={onDone} />
          <p className="text-soft mt-2 text-center text-xs">Du meldest dich einmal bei Steam an. Skinwatch liest dein Passwort nicht aus.</p>
          <div className="text-dim before:bg-line after:bg-line mt-4 flex items-center gap-3 text-xs before:h-px before:flex-1 after:h-px after:flex-1">
            oder selbst kopieren
          </div>
        </div>
      )}
      {(!desktop || isProtected) && (
        <p className="text-soft mb-4 text-left">
          {isProtected
            ? 'Diese Skins stehen bei Steam auf einer eigenen Seite. Steht dort nur „null“, hast du keine. Kopier es trotzdem.'
            : 'Melde dich zuerst in diesem Browser bei Steam an, sonst fehlen gesperrte Skins.'}
        </p>
      )}
      <ol className="w-full space-y-4 text-left">
        <Step number={1}>
          <Button
            variant="primary"
            disabled={isProtected && !steamId}
            onClick={() => {
              if (isProtected) openUrl.mutate({ url: `https://steamcommunity.com/inventory/${steamId}/730/16?l=english&count=2000` })
              else openInventory.mutate(undefined)
              field.current?.focus()
            }}
          >
            Im Browser öffnen
            <ExternalLink className="size-3.5" aria-hidden />
          </Button>
          {openPage.isError && (
            <ErrorText className="mt-2 text-alarm">
              Der Browser lässt sich nicht öffnen: {errorMessage(openPage.error)}
            </ErrorText>
          )}
        </Step>
        <Step number={2}>
          <p className="flex h-8 items-center gap-1.5">
            Alles markieren {hasKeyboard && <Kbd>{shortcut('A')}</Kbd>} und kopieren {hasKeyboard && <Kbd>{shortcut('C')}</Kbd>}
          </p>
        </Step>
        <Step number={3}>
          <div className="relative">
            <textarea
              ref={field}
              value={importInventory.isPending ? '' : pasted}
              readOnly={importInventory.isPending}
              onChange={() => undefined}
              onPaste={(event) => {
                event.preventDefault()
                if (importInventory.isPending) return
                const json = event.clipboardData.getData('text/plain')
                setPasted(json.slice(0, SHOWN_CHARACTERS))
                const found = isProtected ? readProtected(json) : 'some'
                if (found === 'none' && !first?.hiddenCount) return onDone()
                if (found !== 'some') {
                  importInventory.reset()
                  return setProblem(
                    found === 'wrong'
                      ? 'Das ist nicht die Seite mit den gesperrten Skins. Öffne sie mit dem Knopf oben.'
                      : 'Steam blendet noch Skins aus. Melde dich in diesem Browser mit dem verbundenen Konto bei Steam an und fang von vorn an.',
                  )
                }
                setProblem('')
                const pages = first ? { json: `${first.json}\n${json}`, complete: !hasMore(first.json) && !hasMore(json) } : { json }
                void importInventory.mutateAsync(pages).then(
                  ({ hiddenCount }) => onDone({ json, hiddenCount }),
                  () => undefined,
                )
              }}
              aria-label="Kopierten Text einfügen"
              aria-invalid={hasError}
              aria-describedby={hasError ? errorId : undefined}
              placeholder={importInventory.isPending ? '' : hasKeyboard ? `Hier einfügen mit ${shortcut('V')}` : 'Hier einfügen'}
              className={cx(
                'bg-canvas placeholder:text-soft focus:border-accent block h-16 w-full resize-none rounded-lg border border-dashed px-3 text-center outline-none select-text',
                pasted ? 'py-2' : 'py-5',
                hasError ? 'border-bad!' : 'border-idle',
              )}
            />
            {importInventory.isPending && (
              <p role="status" className="absolute inset-0 flex items-center justify-center gap-2">
                <Spinner className="text-accent size-4" />
                Inventar wird gelesen
              </p>
            )}
          </div>
          {hasError && (
            <ErrorText id={errorId} className="mt-2 text-alarm">
              {problem || errorMessage(error)}
              {isInvalid && ' In Firefox vorher „Rohdaten“ öffnen.'}
            </ErrorText>
          )}
        </Step>
      </ol>
    </div>
  )
}

const Step = ({ number, children }: { number: number; children: ReactNode }) => (
  <li className="flex gap-3">
    <span aria-hidden className="border-line text-soft money mt-1 flex size-6 shrink-0 items-center justify-center rounded-full border text-xs">
      {number}
    </span>
    <div className="min-w-0 flex-1">{children}</div>
  </li>
)
