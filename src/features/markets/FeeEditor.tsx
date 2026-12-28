import { ExternalLink, Plus, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type FormEvent, type ReactNode, useId, useState } from 'react'
import type { FeeProfile } from '@/bindings/FeeProfile'
import type { MarketStatus } from '@/bindings/MarketStatus'
import { Button, IconButton } from '@/components/ui/Button'
import { TextInput, Toggle } from '@/components/ui/Controls'
import { Badge } from '@/components/ui/Display'
import { COLLAPSE, ErrorText, Reveal, Swap } from '@/components/ui/Motion'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { useCommand } from '@/lib/queries'
import {
  belowPayoutMinimum,
  belowPurchaseMinimum,
  type FeeDraft,
  parseAmount,
  parseDraft,
  parsePercent,
  parseTierStart,
  purchaseCost,
  saleProceeds,
  toDraft,
} from './fees'
import { CONFIDENCE, shortMoney } from './labels'

const EXAMPLE_CENTS = 10_000
const PERCENT_ERROR = '0 bis 50 %'
const AMOUNT_ERROR = 'Betrag wie 0,35'

type TextField = { [K in keyof FeeDraft]: FeeDraft[K] extends string ? K : never }[keyof FeeDraft]

export function FeeEditor({ market }: { market: MarketStatus }) {
  const { info, fees, feesCustomized } = market
  const [shownFees, setShownFees] = useState(fees)
  const [draft, setDraft] = useState(() => toDraft(fees))
  const command = useCommand('set_market_fees')
  const openUrl = useCommand('open_url')
  if (shownFees !== fees) {
    setShownFees(fees)
    setDraft(toDraft(fees))
  }

  const parsed = parseDraft(draft, fees)
  const changed = JSON.stringify(parsed) !== JSON.stringify(parseDraft(toDraft(fees), fees))
  const unconfirmed = fees.confidence === 'unknown' || fees.confidence === 'thirdParty'
  const saved = command.isSuccess && !changed
  const error = command.error ?? openUrl.error
  const { sourceUrl } = fees

  const patch = (next: Partial<FeeDraft>) => setDraft((current) => ({ ...current, ...next }))
  const text = (field: TextField) => ({ value: draft[field], onChange: (value: string) => patch({ [field]: value }) })
  const patchTier = (key: number, next: Partial<FeeDraft['tiers'][number]>) =>
    patch({ tiers: draft.tiers.map((tier) => (tier.key === key ? { ...tier, ...next } : tier)) })
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (parsed) command.mutate({ id: info.id, fees: parsed })
  }

  return (
    <section aria-label="Gebühren">
      <form onSubmit={save} noValidate>
        <div className="flex flex-col gap-4 p-4">
          <div className="flex items-center gap-2">
            <h3 className="flex-1 font-semibold">Gebühren</h3>
            <Badge tone={CONFIDENCE[fees.confidence].tone}>{CONFIDENCE[fees.confidence].label}</Badge>
          </div>
          {fees.confidence === 'unknown' && (
            <p className="text-warn">Gebühr nicht bestätigt, das Beispiel ist geschätzt. Speichere den echten Wert von der Seite.</p>
          )}
          <Example fees={parsed} canSell={info.canSell} canBuy={info.canBuy} />
          {(fees.note || sourceUrl) && (
            <div className="text-soft flex flex-col items-start gap-2 select-text">
              {fees.note && <p>{fees.note}</p>}
              {sourceUrl && (
                <Button variant="ghost" className="-ml-2 px-2" onClick={() => openUrl.mutate({ url: sourceUrl })}>
                  Quelle ansehen
                  <ExternalLink className="size-3.5" aria-hidden />
                </Button>
              )}
            </div>
          )}

          {info.canSell && (
            <fieldset className="flex flex-col gap-2">
              <legend className="label-mono mb-2">Verkaufen</legend>
              <Field label="Verkaufsgebühr" unit="%" error={parsePercent(draft.sell) === null && PERCENT_ERROR} {...text('sell')} />
              <div className="-mt-2">
                <AnimatePresence initial={false}>
                  {draft.tiers.map((tier, index) => {
                    const others = draft.tiers.filter((other) => other.key !== tier.key).map((other) => other.from)
                    const untouched = !tier.from && !tier.percent
                    const fromError = !untouched && parseTierStart(tier.from, others) === null
                    const percentError = !untouched && parsePercent(tier.percent) === null
                    return (
                      <motion.div
                        key={tier.key}
                        {...COLLAPSE}
                        role="group"
                        aria-label={`Preisstufe ${index + 1}`}
                        className="overflow-clip pt-2 [overflow-clip-margin:4px]"
                      >
                        <div className="flex items-center gap-2">
                          <span className="text-soft">Ab</span>
                          <UnitInput
                            label={`Stufe ${index + 1}: Preis ab`}
                            unit="€"
                            invalid={fromError}
                            value={tier.from}
                            onChange={(from) => patchTier(tier.key, { from })}
                          />
                          <span className="text-soft">dann</span>
                          <UnitInput
                            label={`Stufe ${index + 1}: Gebühr`}
                            unit="%"
                            invalid={percentError}
                            value={tier.percent}
                            onChange={(percent) => patchTier(tier.key, { percent })}
                          />
                          <IconButton
                            label={`Stufe ${index + 1} entfernen`}
                            onClick={() => patch({ tiers: draft.tiers.filter((other) => other.key !== tier.key) })}
                          >
                            <X />
                          </IconButton>
                        </div>
                        {untouched && (
                          <p className="text-dim mt-1 text-right text-[11px]">Trag Preis und Gebühr ein oder entferne die Stufe.</p>
                        )}
                        {(fromError || percentError) && (
                          <ErrorText className="mt-1 text-right text-[11px] text-red-300">
                            {fromError ? 'Jede Stufe braucht einen eigenen Preis über 0 €' : PERCENT_ERROR}
                          </ErrorText>
                        )}
                      </motion.div>
                    )
                  })}
                </AnimatePresence>
              </div>
              <Button
                variant="ghost"
                className="-ml-2 self-start px-2"
                onClick={() =>
                  patch({
                    tiers: [...draft.tiers, { key: Math.max(-1, ...draft.tiers.map((tier) => tier.key)) + 1, from: '', percent: '' }],
                  })
                }
              >
                <Plus className="size-3.5" aria-hidden />
                Andere Gebühr ab einem Preis
              </Button>
            </fieldset>
          )}

          {info.canSell && (
            <fieldset className="flex flex-col gap-2">
              <legend className="label-mono mb-2">Geld auszahlen</legend>
              <Switch label="Auszahlung möglich" checked={draft.payoutPossible} onChange={(payoutPossible) => patch({ payoutPossible })} />
              <Reveal show={draft.payoutPossible} className="-mt-2">
                <div className="flex flex-col gap-2 pt-2">
                  <Field
                    label="Auszahlungsgebühr"
                    unit="%"
                    error={parsePercent(draft.payout) === null && PERCENT_ERROR}
                    {...text('payout')}
                  />
                  <Field
                    label="Dazu fest"
                    unit="€"
                    error={parseAmount(draft.payoutFixed) === null && AMOUNT_ERROR}
                    {...text('payoutFixed')}
                  />
                  <Field
                    label="Auszahlung erst ab"
                    unit="€"
                    error={parseAmount(draft.payoutMin) === null && AMOUNT_ERROR}
                    {...text('payoutMin')}
                  />
                </div>
              </Reveal>
              <Switch
                label="Guthaben für Käufe nutzbar"
                checked={draft.balanceReusable}
                onChange={(balanceReusable) => patch({ balanceReusable })}
              />
            </fieldset>
          )}

          {info.canBuy && (
            <fieldset className="flex flex-col gap-2">
              <legend className="label-mono mb-2">Kaufen</legend>
              <Field
                label="Einzahlungsgebühr"
                unit="%"
                error={parsePercent(draft.deposit) === null && PERCENT_ERROR}
                {...text('deposit')}
              />
              <Field
                label="Dazu fest"
                unit="€"
                error={parseAmount(draft.depositFixed) === null && AMOUNT_ERROR}
                {...text('depositFixed')}
              />
              <Field
                label="Mindestkauf"
                unit="€"
                error={parseAmount(draft.purchaseMin) === null && AMOUNT_ERROR}
                {...text('purchaseMin')}
              />
            </fieldset>
          )}
        </div>

        <footer className="border-line bg-surface sticky bottom-0 z-10 border-t px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          {error != null && <ErrorText className="mb-2 text-red-300">{errorMessage(error)}</ErrorText>}
          <div className="flex items-center gap-2 max-md:flex-wrap">
            <Button type="submit" variant="primary" busy={command.isPending} disabled={!parsed || (!changed && !unconfirmed)}>
              {!changed && unconfirmed ? 'Gebühren stimmen so' : 'Gebühren speichern'}
            </Button>
            {changed && !command.isPending && (
              <Button variant="ghost" onClick={() => setDraft(toDraft(fees))}>
                Verwerfen
              </Button>
            )}
            <span role="status" className="text-soft flex-1">
              {saved && (command.variables.fees ? 'Gespeichert' : 'Standard gilt wieder')}
            </span>
            {feesCustomized && !changed && (
              <Button variant="ghost" disabled={command.isPending} onClick={() => command.mutate({ id: info.id, fees: null })}>
                Auf Standard zurück
              </Button>
            )}
          </div>
        </footer>
      </form>
    </section>
  )
}

function Example({ fees, canSell, canBuy }: { fees: FeeProfile | null; canSell: boolean; canBuy: boolean }) {
  return (
    <div aria-live="polite" className="border-line bg-canvas divide-line money divide-y rounded-xl border px-3">
      {!fees ? (
        <p className="text-soft py-3">Beispiel erscheint, sobald alle Felder stimmen.</p>
      ) : (
        <>
          {canSell && (
            <p className="flex items-baseline justify-between gap-3 py-2.5">
              <span className="text-soft">Bei 100 € Verkauf bekommst du{!fees.payoutPossible && ' als Guthaben'}</span>{' '}
              <Amount cents={saleProceeds(fees, EXAMPLE_CENTS)} />
            </p>
          )}
          {canSell && belowPayoutMinimum(fees, EXAMPLE_CENTS) && (
            <p className="text-warn py-2.5">Auszahlung erst ab {shortMoney(fees.payoutMinCents)} Guthaben.</p>
          )}
          {canBuy && (
            <p className="flex items-baseline justify-between gap-3 py-2.5">
              <span className="text-soft">Für 100 € Einkauf zahlst du</span> <Amount cents={purchaseCost(fees, EXAMPLE_CENTS)} />
            </p>
          )}
          {canBuy && belowPurchaseMinimum(fees, EXAMPLE_CENTS) && (
            <p className="text-warn py-2.5">Kauf erst ab {shortMoney(fees.purchaseMinCents)}.</p>
          )}
        </>
      )}
    </div>
  )
}

const Amount = ({ cents }: { cents: number }) => (
  <strong className="text-lg font-medium whitespace-nowrap">
    <Swap value={String(cents)}>{formatMoney(cents)}</Swap>
  </strong>
)

function Switch({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <div className="flex h-8 items-center justify-between gap-3 touch:h-11">
      <span className="text-soft">{label}</span>
      <Toggle label={label} checked={checked} onChange={onChange} />
    </div>
  )
}

interface UnitInputProps {
  label: string
  unit: '%' | '€'
  value: string
  onChange: (value: string) => void
  invalid: boolean
  describedBy?: string
  id?: string
}

function UnitInput({ label, unit, value, onChange, invalid, describedBy, id }: UnitInputProps) {
  return (
    <span className="relative w-28 shrink-0 max-md:w-24">
      <TextInput
        id={id}
        aria-label={id ? undefined : label}
        aria-invalid={invalid}
        aria-describedby={describedBy}
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={cx('money pr-7 text-right', invalid && 'border-bad!')}
      />
      <span aria-hidden className="text-dim pointer-events-none absolute inset-y-0 right-2.5 flex items-center">
        {unit}
      </span>
    </span>
  )
}

function Field({
  label,
  unit,
  value,
  onChange,
  error,
}: {
  label: string
  unit: '%' | '€'
  value: string
  onChange: (value: string) => void
  error: ReactNode
}) {
  const id = useId()
  const errorId = `${id}-error`
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={id} className="text-soft">
          {label}
        </label>
        <UnitInput
          id={id}
          label={label}
          unit={unit}
          value={value}
          onChange={onChange}
          invalid={Boolean(error)}
          describedBy={error ? errorId : undefined}
        />
      </div>
      {error && (
        <ErrorText id={errorId} className="mt-1 text-right text-[11px] text-red-300">
          {error}
        </ErrorText>
      )}
    </div>
  )
}
