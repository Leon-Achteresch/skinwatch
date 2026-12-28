import { Share2 } from 'lucide-react'
import { IconButton } from '@/components/ui/Button'
import { useToast } from '@/components/ui/Overlay'
import { useAccount } from '@/lib/queries'

export function ShareButton({ name }: { name: string }) {
  const address = useAccount().data?.url
  const toast = useToast()
  if (!address) return null
  const share = async () => {
    const { href: url } = new URL(`/?item=${encodeURIComponent(name)}`, address)
    try {
      if ('share' in navigator && matchMedia('(pointer: coarse)').matches) return await navigator.share({ title: name, url })
      await navigator.clipboard.writeText(url)
      toast({ tone: 'info', text: 'Link kopiert' })
    } catch (error) {
      if ((error as Error).name !== 'AbortError') toast({ tone: 'error', text: 'Nicht geteilt. Versuch es noch einmal.' })
    }
  }
  return (
    <IconButton label="Teilen" onClick={() => void share()}>
      <Share2 />
    </IconButton>
  )
}
