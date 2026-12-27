import { type ComponentProps, type ReactNode, useEffect, useId, useState } from 'react'
import { cx } from '@/lib/cx'
import { formatMoney, parseMoney } from '@/lib/format'

export function Toggle({ checked, onChange, label, disabled }: {
  checked: boolean
  onChange: (checked: boolean) => void
  label: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        'touch:after:absolute touch:after:-inset-3 relative h-5 w-9 shrink-0 rounded-full transition-colors disabled:opacity-40',
        checked ? 'bg-accent' : 'bg-neutral-600',
      )}
    >
      <span
        className={cx(
          'absolute top-0.5 left-0.5 size-4 rounded-full transition-transform',
          checked ? 'translate-x-4 bg-black' : 'bg-white',
        )}
      />
    </button>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: {
  value: T
  options: { value: T; label: ReactNode }[]
  onChange: (value: T) => void
  label: string
}) {
  return (
    <div role="radiogroup" aria-label={label} className="bg-surface inline-flex rounded-full p-1">
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          onClick={() => onChange(option.value)}
          className={cx(
            'touch:relative touch:h-9 touch:min-w-11 touch:after:absolute touch:after:inset-x-0 touch:after:-inset-y-1 h-6 rounded-full px-3 text-xs font-medium transition-colors',
            option.value === value ? 'bg-active text-ink' : 'text-dim hover:text-ink',
          )}
        >
          {option.label}
        </button>
      ))}
    </div>
  )
}

export function TextInput({ className, ...props }: ComponentProps<'input'>) {
  return (
    <input
      className={cx(
        'border-line bg-canvas placeholder:text-dim focus:border-dim h-8 w-full rounded-lg border px-2.5 text-[13px] outline-none select-text touch:h-11',
        className,
      )}
      spellCheck={false}
      autoComplete="off"
      {...props}
    />
  )
}

export function MoneyInput({ cents, onCommit, label, placeholder = 'Kein Ziel', className }: {
  cents: number | null
  onCommit: (cents: number | null) => void
  label: string
  placeholder?: string
  className?: string
}) {
  const shown = cents === null ? '' : formatMoney(cents)
  const [draft, setDraft] = useState(shown)
  const [left, setLeft] = useState(false)
  const errorId = useId()
  useEffect(() => setDraft(shown), [shown])
  const parsed = parseMoney(draft)
  const invalid = Number.isNaN(parsed) || parsed === 0
  const commit = () => {
    if (invalid) setLeft(true)
    else if (parsed !== cents) onCommit(parsed)
    else setDraft(shown)
  }
  return (
    <>
      <TextInput
        value={draft}
        onChange={(event) => {
          setLeft(false)
          setDraft(event.target.value)
        }}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === 'Enter') event.currentTarget.blur()
          if (event.key === 'Escape') {
            event.stopPropagation()
            setDraft(shown)
          }
        }}
        inputMode="decimal"
        aria-label={label}
        aria-invalid={invalid}
        aria-describedby={invalid ? errorId : undefined}
        placeholder={placeholder}
        className={cx('money text-right', invalid && 'border-bad!', className)}
      />
      {invalid && (
        <span id={errorId} role="alert" className={left ? 'mt-1 block w-full text-right text-[11px] leading-4 text-red-300' : 'sr-only'}>
          Betrag wie 12,50
        </span>
      )}
    </>
  )
}
