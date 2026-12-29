import { ArrowUpRight, Copy, PiggyBank, SearchX, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import type { GonePurchase } from '@/bindings/GonePurchase'
import type { InventoryItem } from '@/bindings/InventoryItem'
import { Button, IconButton } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { ItemImage, ItemName } from '@/components/ui/Display'
import { ListRow } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { formatMoney, formatPayout, formatSignedMoney, parseMoney } from '@/lib/format'
import { useCommand } from '@/lib/queries'
import { asTable, formatDay } from './depot'
import { filterItems, formatFloat, NO_FILTER } from './model'
import { copyName, Gain, PaidInput, useSavePurchase } from './PaidInput'

const PAGE = 40
const FIRST_SKINS = '2013-08-13'
const TAX_LAW = 'https://www.gesetze-im-internet.de/estg/__23.html'
const isoDay = (at: number) => new Intl.DateTimeFormat('sv-SE').format(at)

function yearAfter(at: number) {
  const day = new Date(at)
  day.setFullYear(day.getFullYear() + 1)
  return day.getTime()
}

export function PurchaseDialog({ open, items, gone, settledCents, onClose }: {
  open: boolean
  items: InventoryItem[]
  gone: GonePurchase[]
  settledCents: number | null
  onClose: () => void
}) {
  return (
    <Dialog open={open} onClose={onClose} label="Kaufpreise" className="flex w-[720px] flex-col md:max-w-[calc(100%-2rem)]">
      <DialogHeader title="Was hast du bezahlt?" onClose={onClose}>
        <CopyTable items={items} />
      </DialogHeader>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto p-4 max-md:max-h-[72dvh]">
        {settledCents !== null && (
          <p className="text-soft flex items-center gap-2">
            <PiggyBank className="text-accent size-4" aria-hidden />
            Mit verkauften Skins {settledCents < 0 ? 'verloren' : 'verdient'}:
            <strong className={cx('money font-semibold', settledCents < 0 ? 'text-warn' : 'text-accent')}>{formatSignedMoney(settledCents)}</strong>
          </p>
        )}
        <Gone gone={gone} />
        <Own items={items} />
      </div>
    </Dialog>
  )
}

function CopyTable({ items }: { items: InventoryItem[] }) {
  const toast = useToast()
  const copy = () =>
    navigator.clipboard.writeText(asTable(items)).then(
      () => toast({ tone: 'info', text: 'Kopiert. Jetzt in Excel oder Numbers einfügen.' }),
      () => toast({ tone: 'error', text: 'Kopieren hat nicht geklappt.' }),
    )
  return (
    <Button variant="ghost" className="px-3!" onClick={() => void copy()}>
      <Copy className="size-3.5" aria-hidden />
      <span>
        Als Tabelle<span className="max-md:hidden"> kopieren</span>
      </span>
    </Button>
  )
}

function Gone({ gone }: { gone: GonePurchase[] }) {
  return (
    <AnimatePresence initial={false}>
      {gone.length > 0 && (
        <motion.section key="gone" aria-label="Nicht mehr im Inventar" exit={{ opacity: 0, height: 0 }} className="border-warn/30 bg-warn/5 shrink-0 overflow-clip rounded-xl border">
          <p className="px-3.5 pt-3 font-medium">Nicht mehr im Inventar. Wie viel hast du nach Gebühren bekommen?</p>
          <ul className="divide-line divide-y">
            <AnimatePresence initial={false}>
              {gone.map((purchase) => (
                <GoneRow key={purchase.id} gone={purchase} />
              ))}
            </AnimatePresence>
          </ul>
        </motion.section>
      )}
    </AnimatePresence>
  )
}

function GoneRow({ gone: { id, item, floatValue, purchase } }: { gone: GonePurchase }) {
  const [draft, setDraft] = useState('')
  const settle = useCommand('settle_purchase')
  const toast = useToast()
  const cents = parseMoney(draft)
  const isValid = cents !== null && !Number.isNaN(cents)
  const finish = (soldCents: number | null) =>
    settle.mutate(
      { id, soldCents },
      {
        onError: (error) => toast({ tone: 'error', text: errorMessage(error) }),
        onSuccess: () => {
          if (soldCents === null) return
          const gain = (soldCents - purchase.priceCents) * purchase.quantity
          toast({ tone: 'info', text: `${formatSignedMoney(gain)} ${gain < 0 ? 'Verlust' : 'Gewinn'} eingetragen` })
        },
      },
    )
  const facts = [
    `Bezahlt ${formatMoney(purchase.priceCents)}${purchase.quantity > 1 ? ' je Stück' : ''}`,
    purchase.quantity > 1 ? `${purchase.quantity} Stück` : floatValue !== null && `Float ${formatFloat(floatValue)}`,
  ]
  return (
    <ListRow>
      <form
        className="flex items-center gap-3 px-3.5 py-2.5 max-md:flex-wrap"
        onSubmit={(event) => {
          event.preventDefault()
          if (isValid) finish(cents)
        }}
      >
        <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-10 w-13" />
        <div className="min-w-0 flex-1">
          <ItemName item={item} />
          <p className="text-dim money truncate text-[11px] leading-4">{facts.filter(Boolean).join(' · ')}</p>
        </div>
        <div className="flex items-center gap-2 max-md:w-full min-[400px]:max-md:pl-16">
          <TextInput
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            inputMode="decimal"
            aria-label={`Verkaufspreis ${item.name}`}
            aria-invalid={Number.isNaN(cents)}
            placeholder={purchase.quantity > 1 ? 'je Stück' : 'Verkauft für'}
            className={cx('money w-28! text-right max-md:flex-1', Number.isNaN(cents) && 'border-bad!')}
          />
          <Button type="submit" variant="primary" className="px-3!" disabled={!isValid} busy={settle.isPending}>
            Fertig
          </Button>
          <IconButton label={`${item.name} nicht mehr verfolgen`} disabled={settle.isPending} onClick={() => finish(null)}>
            <X />
          </IconButton>
        </div>
      </form>
    </ListRow>
  )
}

function Own({ items }: { items: InventoryItem[] }) {
  const [query, setQuery] = useState('')
  const [limit, setLimit] = useState(PAGE)
  const openUrl = useCommand('open_url')
  const found = useMemo(() => filterItems(items.filter(({ marketable }) => marketable), { ...NO_FILTER, query }), [items, query])
  return (
    <section aria-label="Deine Skins" className="flex flex-col gap-3">
      <TextInput type="search" aria-label="Kaufpreise durchsuchen" placeholder="Skin suchen" value={query} onChange={(event) => setQuery(event.target.value)} />
      {found.length ? (
        <ul className="border-line divide-line divide-y rounded-xl border">
          {found.slice(0, limit).map((owned) => (
            <OwnRow key={owned.assetId} owned={owned} />
          ))}
        </ul>
      ) : (
        <p className="text-soft flex items-center justify-center gap-2 py-8">
          <SearchX className="size-4" aria-hidden /> Kein Skin passt dazu.
        </p>
      )}
      {found.length > limit && (
        <Button className="self-center" onClick={() => setLimit((current) => current + PAGE)}>
          Mehr anzeigen
        </Button>
      )}
      <p className="text-dim text-[11px] leading-4">
        Ein Jahr Haltedauer spielt bei privaten Verkäufen oft eine Rolle. Ob das für Skins gilt, ist amtlich nicht geklärt. Keine Steuerberatung.{' '}
        <button type="button" className="hover:text-ink inline-flex items-center underline" onClick={() => openUrl.mutate({ url: TAX_LAW })}>
          § 23 EStG <ArrowUpRight className="size-3" aria-hidden />
        </button>
      </p>
    </section>
  )
}

function OwnRow({ owned }: { owned: InventoryItem }) {
  const { item, quantity, floatValue, purchase, bestSellCents } = owned
  const { save, refused } = useSavePurchase(owned)
  const facts = [
    bestSellCents !== null && `Jetzt ${formatPayout(bestSellCents)}${quantity > 1 ? ' je Stück' : ''}`,
    quantity > 1 ? `${quantity} Stück` : floatValue !== null && `Float ${formatFloat(floatValue)}`,
    purchase && purchase.quantity < quantity && `Kaufpreis für ${purchase.quantity} davon`,
  ]
  return (
    <li className="grid grid-cols-[52px_minmax(0,1fr)_112px_136px_120px] items-center gap-x-3 px-3.5 py-2.5 max-md:grid-cols-[52px_minmax(0,0.8fr)_minmax(0,1fr)] max-md:gap-y-2">
      <ItemImage src={item.imageUrl} glow={item.rarityColor} decor={owned} className="h-10 w-13" />
      <div className="min-w-0 max-md:col-span-2">
        <ItemName item={item} nameTag={owned.nameTag} />
        <p className="text-dim money truncate text-[11px] leading-4">{facts.filter(Boolean).join(' · ')}</p>
      </div>
      <div className="max-md:col-start-2 max-[359px]:col-span-2">
        <PaidInput owned={owned} />
      </div>
      <TextInput
        key={refused}
        type="date"
        aria-label={`Kaufdatum ${copyName(owned)}`}
        disabled={!purchase}
        defaultValue={purchase?.boughtAt ? isoDay(purchase.boughtAt) : ''}
        min={FIRST_SKINS}
        max={isoDay(Date.now())}
        onChange={({ target }) => {
          if (!purchase || !target.validity.valid) return
          save({ priceCents: purchase.priceCents, boughtAt: target.value ? new Date(`${target.value}T12:00`).getTime() : null })
        }}
        className="money disabled:opacity-40 max-[359px]:col-span-2 max-[359px]:col-start-2"
      />
      <p className="money text-right max-md:col-span-2 max-md:col-start-2 max-md:text-left">
        <Gain owned={owned} />
        {purchase?.boughtAt && <span className="text-dim block text-[11px] leading-4">1 Jahr ab {formatDay(yearAfter(purchase.boughtAt))}</span>}
      </p>
    </li>
  )
}
