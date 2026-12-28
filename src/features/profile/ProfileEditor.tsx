import { Camera, Check, Crosshair, ImagePlus, type LucideIcon, Search, Type } from 'lucide-react'
import { motion } from 'motion/react'
import { type ReactNode, useId, useMemo, useRef, useState } from 'react'
import type { CatalogItem } from '@/bindings/CatalogItem'
import type { Profile } from '@/bindings/Profile'
import type { ProfilePicture } from '@/bindings/ProfilePicture'
import { Button } from '@/components/ui/Button'
import { TextInput } from '@/components/ui/Controls'
import { ItemImage, MarketMark, Skeleton } from '@/components/ui/Display'
import { Burst } from '@/components/ui/Effects'
import { ErrorText, Reveal } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { stackValue } from '@/features/inventory/model'
import { errorMessage } from '@/lib/api'
import { cx } from '@/lib/cx'
import { splitName } from '@/lib/format'
import { useAccount, useAppState, useCommand, useProfile, useSearch, useStoredInventory } from '@/lib/queries'
import { Avatar } from './Avatar'
import { toPhoto } from './photo'
import { nameOf, pictureOf } from './useMe'

const LONGEST_NAME = 40
const SHOWN_SKINS = 12
const SPARKS = ['#b8f03c', '#ffffff', '#7c5cff']

const PICTURES: { value: ProfilePicture; label: string; icon: LucideIcon | null }[] = [
  { value: 'steam', label: 'Steam', icon: null },
  { value: 'photo', label: 'Foto', icon: Camera },
  { value: 'skin', label: 'Skin', icon: Crosshair },
  { value: 'initials', label: 'Kürzel', icon: Type },
]

export function ProfileEditor({ open, onClose }: { open: boolean; onClose: () => void }) {
  const profile = useProfile().data
  return (
    <Dialog open={open} onClose={onClose} label="Profil bearbeiten" className="w-[440px]">
      <DialogHeader title="Profil bearbeiten" onClose={onClose} />
      {profile ? <Editor profile={profile} onClose={onClose} /> : <Skeleton className="m-4 h-96 rounded-2xl!" />}
    </Dialog>
  )
}

function Editor({ profile, onClose }: { profile: Profile; onClose: () => void }) {
  const steam = useAppState().data?.account
  const email = useAccount().data?.email
  const save = useCommand('save_profile')
  const toast = useToast()
  const [draft, setDraft] = useState({ name: profile.name, picture: profile.picture, photo: profile.photo, favorite: profile.favorite })
  const [problem, setProblem] = useState<string | null>(null)
  const [changes, setChanges] = useState(0)
  const file = useRef<HTMLInputElement>(null)
  const nameId = useId()
  const name = nameOf(draft, steam, email)
  const change = (patch: Partial<typeof draft>) => {
    setProblem(null)
    setDraft((current) => ({ ...current, ...patch }))
    if (patch.name === undefined) setChanges((count) => count + 1)
  }
  const choose = (picture: ProfilePicture) => {
    if (picture === 'photo' && (draft.picture === 'photo' || !draft.photo)) file.current?.click()
    else change({ picture })
  }
  const load = (chosen: File | undefined) => {
    if (!chosen) return
    toPhoto(chosen).then(
      (photo) => change({ picture: 'photo', photo }),
      (error) => setProblem(errorMessage(error)),
    )
  }
  const submit = () =>
    save.mutate(
      { profile: { ...draft, name: draft.name.trim(), favorite: draft.favorite?.name ?? null } },
      {
        onSuccess: () => {
          onClose()
          toast({ tone: 'info', text: 'Profil gespeichert' })
        },
        onError: (error) => setProblem(errorMessage(error)),
      },
    )

  return (
    <form
      className="space-y-5 p-4"
      onSubmit={(event) => {
        event.preventDefault()
        submit()
      }}
    >
      <div className="flex flex-col items-center gap-2 pt-1">
        <span className="relative">
          <motion.span key={changes} initial={changes ? { scale: 0.8, rotate: -8 } : false} animate={{ scale: 1, rotate: 0 }} transition={{ type: 'spring', visualDuration: 0.4, bounce: 0.55 }} className="block">
            <Avatar name={name} picture={pictureOf(draft, steam)} isSkin={draft.picture === 'skin'} glow={draft.favorite?.rarityColor} className="size-24 text-xl" />
          </motion.span>
          {changes > 0 && <Burst key={`burst-${changes}`} colors={SPARKS} reach={70} />}
        </span>
        <p className="max-w-full truncate text-lg font-semibold tracking-tight">{name}</p>
      </div>
      <div role="radiogroup" aria-label="Dein Bild" className="grid grid-cols-4 gap-2">
        {PICTURES.map(({ value, label, icon: Icon }) => {
          const active = draft.picture === value
          return (
            <motion.button
              key={value}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => choose(value)}
              whileTap={{ scale: 0.94 }}
              className={cx(
                'relative flex h-18 flex-col items-center justify-center gap-1.5 rounded-2xl border text-xs font-medium',
                active ? 'border-accent bg-accent/10' : 'border-line bg-canvas text-soft hover:text-ink',
              )}
            >
              {Icon ? <Icon className="size-5" aria-hidden /> : <MarketMark id="steam" name="Steam" />}
              {value === 'photo' && active ? 'Anderes Foto' : label}
              {active && (
                <span aria-hidden className="bg-accent absolute top-1.5 right-1.5 flex size-4 items-center justify-center rounded-full text-on-accent">
                  <Check className="size-3" strokeWidth={3} />
                </span>
              )}
            </motion.button>
          )
        })}
      </div>
      <input
        ref={file}
        type="file"
        hidden
        aria-label="Foto wählen"
        accept="image/jpeg,image/png,image/webp"
        onChange={(event) => {
          load(event.target.files?.[0])
          event.target.value = ''
        }}
      />
      <div>
        <label htmlFor={nameId} className="mb-1.5 block font-medium">
          Name
        </label>
        <TextInput
          id={nameId}
          value={draft.name}
          maxLength={LONGEST_NAME}
          placeholder={nameOf({ name: '' }, steam, email)}
          onChange={(event) => change({ name: event.target.value })}
          className="h-10"
        />
      </div>
      <Favorite chosen={draft.favorite} needed={draft.picture === 'skin' && !draft.favorite} onChoose={(favorite) => change({ favorite })} />
      <Reveal show={problem !== null}>
        <ErrorText className="text-alarm">{problem}</ErrorText>
      </Reveal>
      <div className="flex justify-end gap-2 max-md:flex-col-reverse">
        <Button disabled={save.isPending} onClick={onClose}>
          Abbrechen
        </Button>
        <Button type="submit" variant="primary" busy={save.isPending}>
          Speichern
        </Button>
      </div>
    </form>
  )
}

function Favorite({ chosen, needed, onChoose }: { chosen: CatalogItem | null; needed: boolean; onChoose: (item: CatalogItem | null) => void }) {
  const [query, setQuery] = useState('')
  const inventory = useStoredInventory().data
  const search = useSearch(query)
  const own = useMemo(() => {
    const byValue = (inventory?.items ?? []).filter(({ item }) => item.rarityColor && item.imageUrl).toSorted((a, b) => (stackValue(b) ?? 0) - (stackValue(a) ?? 0))
    const items = [...(chosen ? [chosen] : []), ...byValue.map(({ item }) => item)]
    return [...new Map(items.map((item) => [item.name, item])).values()].slice(0, SHOWN_SKINS)
  }, [inventory, chosen])
  const searching = query.trim().length >= 2
  const items = searching ? (search.data ?? []).slice(0, SHOWN_SKINS) : own
  return (
    <fieldset className="min-w-0">
      <legend className="mb-1.5 font-medium">Lieblingsskin</legend>
      <p className={cx('mb-2 text-xs', needed ? 'text-warn' : 'text-dim')}>{needed ? 'Such dir einen Skin für dein Bild aus.' : 'Er schmückt dein Profil.'}</p>
      <div className="relative">
        <Search className="text-dim pointer-events-none absolute inset-y-0 left-3 my-auto size-3.5" aria-hidden />
        <TextInput type="search" aria-label="Lieblingsskin suchen" placeholder="Anderen Skin suchen" value={query} onChange={(event) => setQuery(event.target.value)} className="h-9 pl-8.5" />
      </div>
      <div className="mt-2 min-h-34">
        {items.length ? (
          <ul className="grid grid-cols-6 gap-2 max-md:grid-cols-4">
            {items.map((item) => (
              <SkinChoice key={item.name} item={item} active={item.name === chosen?.name} onChoose={() => onChoose(item.name === chosen?.name ? null : item)} />
            ))}
          </ul>
        ) : (
          <Nothing>{searching ? (search.isPending ? 'Sucht …' : 'Kein Skin gefunden.') : 'Such oben nach einem Skin.'}</Nothing>
        )}
      </div>
    </fieldset>
  )
}

const Nothing = ({ children }: { children: ReactNode }) => (
  <p className="text-dim flex h-34 flex-col items-center justify-center gap-2 text-xs">
    <ImagePlus className="size-5" aria-hidden />
    {children}
  </p>
)

function SkinChoice({ item, active, onChoose }: { item: CatalogItem; active: boolean; onChoose: () => void }) {
  const { title, subtitle, wear } = splitName(item.name)
  return (
    <li>
      <motion.button
        type="button"
        aria-pressed={active}
        aria-label={item.name}
        title={[subtitle, title, wear].filter(Boolean).join(' ')}
        onClick={onChoose}
        whileTap={{ scale: 0.92 }}
        className={cx('block w-full overflow-hidden rounded-xl border-2', active ? 'border-accent' : 'border-transparent hover:border-idle')}
      >
        <ItemImage src={item.imageUrl} glow={item.rarityColor} className="h-14 w-full rounded-none!" />
      </motion.button>
    </li>
  )
}
