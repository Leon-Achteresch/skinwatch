import { LogOut, Mail, QrCode } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Overlay'
import { Avatar } from '@/features/profile/Avatar'
import { ProfileEditor } from '@/features/profile/ProfileEditor'
import { useMe } from '@/features/profile/useMe'
import { useMedia } from '@/lib/media'
import { usePlatform } from '@/lib/platform'
import { belongsToOwner, useAccount, useAppState } from '@/lib/queries'
import { EmailDialog } from './EmailDialog'
import { Group, Row } from './Row'
import { SignOutDialog } from './SignOutDialog'

const month = new Intl.DateTimeFormat('de-DE', { month: 'short', year: 'numeric' })

export function Account() {
  const { desktop, native } = usePlatform()
  const hasMouse = !useMedia('(pointer: coarse)')
  const { data } = useAccount()
  const me = useMe()
  const [opened, setOpened] = useState<'profile' | 'email' | 'signOut' | null>(null)
  const close = () => setOpened(null)
  return (
    <>
      <Group>
        <div className="flex items-center gap-4 p-4 max-md:flex-wrap">
          <Avatar name={me.name} picture={me.picture} isSkin={me.isSkin} glow={me.profile?.favorite?.rarityColor} className="size-16" />
          <div className="min-w-0 flex-1 basis-24">
            <p className="truncate text-lg font-semibold tracking-tight">{me.name}</p>
            {me.profile && <p className="text-dim text-xs">Dabei seit {month.format(me.profile.since)}</p>}
          </div>
          <Button aria-label="Profil bearbeiten" onClick={() => setOpened('profile')}>
            Bearbeiten
          </Button>
        </div>
      </Group>
      <Group index={1}>
        <EmailRow onChange={() => setOpened('email')} />
        {(desktop || (!native && hasMouse)) && data && <PhoneHint url={data.url} />}
        <Row icon={LogOut} label="Dieses Gerät" hint="Deine Listen bleiben im Konto">
          <Button onClick={() => setOpened('signOut')}>Abmelden</Button>
        </Row>
      </Group>
      <ProfileEditor open={opened === 'profile'} onClose={close} />
      <EmailDialog open={opened === 'email'} onClose={close} />
      <SignOutDialog open={opened === 'signOut'} onClose={close} />
    </>
  )
}

function EmailRow({ onChange }: { onChange: () => void }) {
  const { data } = useAccount()
  const isOwner = belongsToOwner(useAppState().data)
  const canChange = data?.selfService && !isOwner
  return (
    <Row
      icon={Mail}
      label={<span className="block break-all select-text">{data?.email ?? 'Dein Konto'}</span>}
      hint={isOwner ? 'Als Betreiber auf dem Server festgelegt' : 'Damit meldest du dich an'}
    >
      {canChange && <Button onClick={onChange}>Ändern</Button>}
    </Row>
  )
}

function PhoneHint({ url }: { url: string }) {
  const toast = useToast()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url)
      toast({ tone: 'info', text: 'Adresse kopiert' })
    } catch {
      toast({ tone: 'error', text: 'Nicht kopiert. Tipp die Adresse am Handy selbst ein.' })
    }
  }
  return (
    <Row icon={QrCode} label="Am Handy öffnen" hint={`Öffne ${url.replace(/^https?:\/\//, '')} und melde dich an`}>
      <Button onClick={() => void copy()}>Adresse kopieren</Button>
    </Row>
  )
}
