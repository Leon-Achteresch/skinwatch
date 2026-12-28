import { LogIn } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { LoginForm } from './LoginForm'
import { PairingPage } from './PairingPage'

export const LOGIN = { title: 'Melde dich an', text: 'Dann siehst du deine Listen und Preise auf jedem Gerät.' }

export function LoginScreen({ onCode }: { onCode: () => void }) {
  return (
    <PairingPage icon={<LogIn />} {...LOGIN}>
      <div className="flex flex-col gap-2">
        <LoginForm />
        <Button variant="ghost" className="h-10 w-full touch:h-12" onClick={onCode}>
          Mit Code koppeln
        </Button>
      </div>
    </PairingPage>
  )
}
