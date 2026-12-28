import { Button } from '@/components/ui/Button'
import { ConnectForm } from './ConnectForm'
import { LoginForm } from './LoginForm'

export function EnterForm({ link, withCode, onSwitch, onConnected }: {
  link: string
  withCode: boolean
  onSwitch: () => void
  onConnected?: () => void
}) {
  return (
    <div className="flex flex-col gap-2">
      {withCode ? <ConnectForm initialLink={link} onConnected={onConnected} /> : <LoginForm onConnected={onConnected} />}
      <Button variant="ghost" className="h-10 w-full touch:h-12" onClick={onSwitch}>
        {withCode ? 'Mit E-Mail anmelden' : 'Mit Code koppeln'}
      </Button>
    </div>
  )
}
