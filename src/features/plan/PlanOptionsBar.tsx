import type { PlanOptions } from '@/bindings/PlanOptions'
import { Segmented, Toggle } from '@/components/ui/Controls'
import { AccountsButton } from '@/features/markets/Accounts'
import { useRegistered } from '@/lib/queries'

export function PlanOptionsBar({ options, onChange }: {
  options: PlanOptions
  onChange: (options: PlanOptions) => void
}) {
  const hasAccounts = useRegistered().size > 0
  return (
    <div role="group" aria-label="Optionen" className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <Segmented
        label="Verkaufsart"
        value={options.instantOnly ? 'instant' : 'list'}
        options={[
          { value: 'list', label: <span title="Selbst einstellen und warten, bis jemand kauft">Mehr Geld</span> },
          { value: 'instant', label: <span title="Direkt an ein bestehendes Kaufangebot">Sofort verkaufen</span> },
        ]}
        onChange={(value) => onChange({ ...options, instantOnly: value === 'instant' })}
      />
      <div className="flex items-center gap-2">
        <span className="text-soft">Max. Seiten</span>
        <Segmented
          label="Höchstens so viele Seiten"
          value={options.maxMarkets === null ? 'any' : String(options.maxMarkets)}
          options={[
            { value: 'any', label: 'Beliebig' },
            { value: '1', label: '1' },
            { value: '2', label: '2' },
            { value: '3', label: '3' },
          ]}
          onChange={(value) => onChange({ ...options, maxMarkets: value === 'any' ? null : Number(value) })}
        />
      </div>
      <label className="text-soft flex items-center gap-2 touch:min-h-11">
        <Toggle
          label="Nur bestätigte Gebühren"
          checked={options.confirmedFeesOnly}
          onChange={(confirmedFeesOnly) => onChange({ ...options, confirmedFeesOnly })}
        />
        Nur bestätigte Gebühren
      </label>
      {(hasAccounts || options.onlyRegistered) && (
        <label className="text-soft flex items-center gap-2 touch:min-h-11">
          <Toggle
            label="Nur Seiten mit Konto"
            checked={options.onlyRegistered}
            onChange={(onlyRegistered) => onChange({ ...options, onlyRegistered })}
          />
          Nur Seiten mit Konto
        </label>
      )}
      <AccountsButton />
    </div>
  )
}
