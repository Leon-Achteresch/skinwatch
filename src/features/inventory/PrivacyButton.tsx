import { Eye, EyeOff } from 'lucide-react'
import { IconButton } from '@/components/ui/Button'
import { setPrivate, usePrivate } from '@/lib/privacy'

export function PrivacyButton({ className }: { className?: string }) {
  const hides = usePrivate()
  return (
    <IconButton label={hides ? 'Depotwert anzeigen' : 'Depotwert verbergen'} className={className} onClick={() => setPrivate(!hides)}>
      {hides ? <EyeOff /> : <Eye />}
    </IconButton>
  )
}
