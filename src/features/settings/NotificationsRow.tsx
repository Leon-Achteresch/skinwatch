import { Toggle } from '@/components/ui/Controls'
import { usePlatform } from '@/lib/platform'
import { Row } from './Row'

export function NotificationsRow({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const { device } = usePlatform()
  if (device === 'browser') return null
  if (device === 'ios') return <Row label="Mitteilungen" hint="In der App unter „Alarme“, als Mitteilung nur am Computer" />
  return (
    <Row label="Mitteilungen" hint="Wenn ein Zielpreis erreicht ist">
      <Toggle label="Mitteilungen" checked={checked} onChange={onChange} />
    </Row>
  )
}
