import { BellRing } from 'lucide-react'
import { Toggle } from '@/components/ui/Controls'
import { usePlatform } from '@/lib/platform'
import { Row } from './Row'

export function NotificationsRow({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const { device } = usePlatform()
  if (device === 'browser') return null
  if (device === 'ios') return <Row icon={BellRing} label="Mitteilungen" hint="In der App unter „Alarme“. Aufs Handy kommen sie, wenn du die Webseite aus Safari auf den Home-Bildschirm legst." />
  return (
    <Row icon={BellRing} label="Mitteilungen" hint="Ziele, freie Skins, Schnäppchen">
      <Toggle label="Mitteilungen" checked={checked} onChange={onChange} />
    </Row>
  )
}
