import type { ReactNode } from 'react'
import { useToast } from '@/components/ui/Overlay'
import { errorMessage, type LegalPage } from '@/lib/api'
import { usePlatform } from '@/lib/platform'
import { useCommand } from '@/lib/queries'

type PageLinkProps = { page: LegalPage; server?: string; className?: string; children: ReactNode }

export function PageLink({ page, server, className, children }: PageLinkProps) {
  const { native } = usePlatform()
  const { mutate } = useCommand('open_page')
  const toast = useToast()
  return (
    <a
      href={`/${page}`}
      target="_blank"
      rel="noopener"
      className={className}
      onClick={(event) => {
        if (!native) return
        event.preventDefault()
        mutate({ page, server }, { onError: (error) => toast({ tone: 'error', text: errorMessage(error) }) })
      }}
    >
      {children}
    </a>
  )
}
