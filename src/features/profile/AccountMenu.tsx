import { ChevronsUpDown, LifeBuoy, LogOut, Settings2, Sparkles, UserRound } from 'lucide-react'
import { useState } from 'react'
import type { ViewProps } from '@/App'
import { Kbd } from '@/components/ui/Display'
import { Menu, MenuItem, MenuLine } from '@/components/ui/Menu'
import { NewsDialog, useNews } from '@/features/news/News'
import { SignOutDialog } from '@/features/settings/SignOutDialog'
import { cx } from '@/lib/cx'
import { formatMoney } from '@/lib/format'
import { shortcut } from '@/lib/platform'
import { useStoredInventory } from '@/lib/queries'
import { Avatar } from './Avatar'
import { useMe } from './useMe'

export function AccountMenu({ goTo, active }: Pick<ViewProps, 'goTo'> & { active: boolean }) {
  const me = useMe()
  const worth = useStoredInventory().data?.totalBestCents
  const { fresh } = useNews()
  const [showing, setShowing] = useState<'news' | 'signOut' | null>(null)
  const close = () => setShowing(null)
  const person = (className: string) => (
    <Avatar name={me.name} picture={me.picture} isSkin={me.isSkin} glow={me.profile?.favorite?.rarityColor} className={className} />
  )
  return (
    <>
      <Menu
        label="Dein Konto"
        faceClass={cx(
          'border-line hover:bg-surface relative flex w-full items-center gap-2.5 rounded-xl border p-2 text-left',
          active ? 'bg-active' : 'bg-surface/60',
        )}
        face={
          <>
            {person('size-8')}
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{me.name}</span>
              <span className={cx('text-dim money block truncate text-[11px] leading-4', !!worth && 'own-money')}>{worth ? formatMoney(worth) : (me.email ?? 'Dein Konto')}</span>
            </span>
            {fresh && <span aria-hidden className="bg-accent size-1.5 rounded-full" />}
            <ChevronsUpDown className="text-dim size-3.5 shrink-0" aria-hidden />
          </>
        }
        header={
          <div className="flex items-center gap-3 px-2.5 pt-2 pb-3">
            {person('size-10')}
            <div className="min-w-0">
              <p className="truncate font-semibold">{me.name}</p>
              <p className="text-dim truncate text-[11px] leading-4">{me.email ?? 'Angemeldet'}</p>
            </div>
          </div>
        }
      >
        <MenuItem icon={UserRound} onSelect={() => goTo('profile')}>
          Profil
        </MenuItem>
        <MenuItem icon={Settings2} onSelect={() => goTo('settings')} hint={<Kbd>{shortcut(',')}</Kbd>}>
          Einstellungen
        </MenuItem>
        <MenuItem icon={Sparkles} onSelect={() => setShowing('news')} hint={fresh && <span className="bg-accent size-1.5 rounded-full" aria-label="neu" />}>
          Neuigkeiten
        </MenuItem>
        <MenuItem icon={LifeBuoy} onSelect={() => goTo('settings', 'help')}>
          Hilfe
        </MenuItem>
        <MenuLine />
        <MenuItem icon={LogOut} danger onSelect={() => setShowing('signOut')}>
          Abmelden
        </MenuItem>
      </Menu>
      <NewsDialog open={showing === 'news'} onClose={close} />
      <SignOutDialog open={showing === 'signOut'} onClose={close} />
    </>
  )
}
