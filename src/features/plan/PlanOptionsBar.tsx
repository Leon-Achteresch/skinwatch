import { SlidersHorizontal, UserCheck } from 'lucide-react'
import { useState } from 'react'
import type { PlanOptions } from '@/bindings/PlanOptions'
import { Segmented, Toggle } from '@/components/ui/Controls'
import { Count, PILL_FACE, Popup, PopupAction, PopupRow } from '@/components/ui/Popup'
import { AccountsDialog } from '@/features/markets/Accounts'
import { useRegistered } from '@/lib/queries'

export function PlanOptionsBar({ options, onChange }: {
  options: PlanOptions
  onChange: (options: PlanOptions) => void
}) {
  const [picking, setPicking] = useState(false)
  const accounts = useRegistered().size
  const active = Number(options.maxMarkets !== null) + Number(options.confirmedFeesOnly) + Number(options.onlyRegistered)
  return (
    <div role="group" aria-label="Optionen" className="flex items-center justify-between gap-2">
      <Segmented
        label="Verkaufsart"
        value={options.instantOnly ? 'instant' : 'list'}
        options={[
          { value: 'list', label: 'Mehr Geld', title: 'Du stellst deine Skins ein und wartest auf einen Käufer' },
          { value: 'instant', label: 'Sofort verkaufen', title: 'Du verkaufst sofort und bekommst meist weniger' },
        ]}
        onChange={(value) => onChange({ ...options, instantOnly: value === 'instant' })}
      />
      <Popup
        label={active ? `Regeln, ${active} aktiv` : 'Regeln'}
        faceClass={PILL_FACE}
        className="w-80"
        face={
          <>
            <SlidersHorizontal aria-hidden /> Regeln <Count value={active} />
          </>
        }
      >
        {(close) => (
          <>
            <PopupRow label="Höchstens" hint="So viele Seiten benutzen">
              <Segmented
                label="Höchstens so viele Seiten"
                value={options.maxMarkets === null ? 'any' : String(options.maxMarkets)}
                options={[
                  { value: 'any', label: 'Egal' },
                  { value: '1', label: '1' },
                  { value: '2', label: '2' },
                  { value: '3', label: '3' },
                ]}
                onChange={(value) => onChange({ ...options, maxMarkets: value === 'any' ? null : Number(value) })}
              />
            </PopupRow>
            <PopupRow label="Nur bestätigte Gebühren" hint="Seiten ohne sichere Gebühr weglassen">
              <Toggle
                label="Nur bestätigte Gebühren"
                checked={options.confirmedFeesOnly}
                onChange={(confirmedFeesOnly) => onChange({ ...options, confirmedFeesOnly })}
              />
            </PopupRow>
            {(accounts > 0 || options.onlyRegistered) && (
              <PopupRow label="Nur Seiten mit Konto" hint="Du musst dich nirgends neu anmelden">
                <Toggle
                  label="Nur Seiten mit Konto"
                  checked={options.onlyRegistered}
                  onChange={(onlyRegistered) => onChange({ ...options, onlyRegistered })}
                />
              </PopupRow>
            )}
            <div className="border-line -mx-1.5 mt-2 -mb-1.5 border-t pt-1.5">
              <PopupAction
                icon={<UserCheck aria-hidden />}
                onClick={() => {
                  close()
                  setPicking(true)
                }}
              >
                Meine Konten{accounts > 0 && ` (${accounts})`}
              </PopupAction>
            </div>
          </>
        )}
      </Popup>
      <AccountsDialog open={picking} onClose={() => setPicking(false)} />
    </div>
  )
}
