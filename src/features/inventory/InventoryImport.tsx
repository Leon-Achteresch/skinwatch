import { ExternalLink } from 'lucide-react'
import { type ReactNode, useId, useRef, useState } from 'react'
import { errorCode, errorMessage } from '@/lib/api'
import { Button } from '@/components/ui/Button'
import { Kbd } from '@/components/ui/Display'
import { ErrorText, Spinner } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import { useMedia } from '@/lib/media'
import { shortcut, usePlatform } from '@/lib/platform'
import { useCommand } from '@/lib/queries'
import { OwnInventoryButton } from './OwnInventoryButton'

const SHOWN_CHARACTERS = 200

export function InventoryImport({ onDone }: { onDone: () => void }) {
  const openPage = useCommand('open_inventory_page')
  const importInventory = useCommand('import_inventory')
  const field = useRef<HTMLTextAreaElement>(null)
  const [pasted, setPasted] = useState('')
  const errorId = useId()
  const { desktop } = usePlatform()
  const hasKeyboard = !useMedia('(pointer: coarse)')
  const error = importInventory.error
  const isInvalid = errorCode(error) === 'invalid_inventory'

  return (
    <div className="w-full">
      {desktop && (
        <div className="mb-4">
          <OwnInventoryButton className="w-full" onDone={onDone} />
          <p className="text-soft mt-2 text-center text-xs">Du meldest dich einmal bei Steam an. Skinwatch liest dein Passwort nicht aus.</p>
          <div className="text-dim before:bg-line after:bg-line mt-4 flex items-center gap-3 text-xs before:h-px before:flex-1 after:h-px after:flex-1">
            oder selbst kopieren
          </div>
        </div>
      )}
      <ol className="w-full space-y-4 text-left">
        <Step number={1}>
          <Button
            variant="primary"
            onClick={() => {
              openPage.mutate(undefined)
              field.current?.focus()
            }}
          >
            Im Browser öffnen
            <ExternalLink className="size-3.5" aria-hidden />
          </Button>
          {openPage.isError && (
            <ErrorText className="mt-2 text-red-300">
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
                void importInventory.mutateAsync({ json }).then(onDone, () => undefined)
              }}
              aria-label="Kopierten Text einfügen"
              aria-invalid={importInventory.isError}
              aria-describedby={importInventory.isError ? errorId : undefined}
              placeholder={importInventory.isPending ? '' : hasKeyboard ? `Hier einfügen mit ${shortcut('V')}` : 'Hier einfügen'}
              className={cx(
                'bg-canvas placeholder:text-soft focus:border-accent block h-16 w-full resize-none rounded-lg border border-dashed px-3 text-center outline-none select-text',
                pasted ? 'py-2' : 'py-5',
                importInventory.isError ? 'border-bad!' : 'border-neutral-600',
              )}
            />
            {importInventory.isPending && (
              <p role="status" className="absolute inset-0 flex items-center justify-center gap-2">
                <Spinner className="text-accent size-4" />
                Inventar wird gelesen
              </p>
            )}
          </div>
          {importInventory.isError && (
            <ErrorText id={errorId} className="mt-2 text-red-300">
              {errorMessage(error)}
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
