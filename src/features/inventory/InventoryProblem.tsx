import { Clock, CloudOff, Lock, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Card, EmptyState } from '@/components/ui/Display'
import { ErrorText, Rise } from '@/components/ui/Motion'
import { errorCode, errorMessage } from '@/lib/api'
import { useCommand } from '@/lib/queries'
import { type FirstPage, InventoryImport } from './InventoryImport'

const PRIVACY_URL = 'https://steamcommunity.com/my/edit/settings'

function explain(error: unknown) {
  const code = errorCode(error) ?? ''
  if (code === 'rate_limited') return { kind: 'steam', icon: <Clock />, title: 'Steam bremst gerade', detail: '' } as const
  if (code === 'steam_unavailable') {
    return { kind: 'steam', icon: <CloudOff />, title: 'Steam antwortet nicht', detail: `${errorMessage(error)} ` } as const
  }
  if (code.includes('private')) return { kind: 'private', icon: <Lock />, title: 'Dein Inventar ist privat', detail: '' } as const
  return { kind: 'other', icon: <CloudOff />, title: 'Inventar nicht geladen', detail: `${errorMessage(error)} ` } as const
}

interface ProblemProps {
  error: unknown
  busy: boolean
  onRetry: () => void
  onImport: () => void
  onImported: (page?: FirstPage) => void
}

export function InventoryProblem({ error, busy, onRetry, onImport, onImported }: ProblemProps) {
  const openUrl = useCommand('open_url')
  const { kind, icon, title, detail } = explain(error)
  if (kind === 'steam') {
    return (
      <EmptyState icon={icon} title={title} text={`${detail}Hol dein Inventar kurz selbst oder versuch es in ein paar Minuten noch einmal.`}>
        <Card className="w-full max-w-sm p-4">
          <InventoryImport onDone={onImported} />
        </Card>
        <Button variant="ghost" busy={busy} onClick={onRetry}>
          Noch einmal versuchen
        </Button>
      </EmptyState>
    )
  }
  const isPrivate = kind === 'private'
  return (
    <EmptyState
      icon={icon}
      title={title}
      text={
        isPrivate
          ? 'Stell bei Steam „Mein Profil“ und „Inventar“ auf „Öffentlich“ und lade dann neu.'
          : detail
      }
    >
      <div className="flex flex-wrap justify-center gap-2">
        {isPrivate && (
          <Button variant="primary" onClick={() => openUrl.mutate({ url: PRIVACY_URL })}>
            Bei Steam freigeben
          </Button>
        )}
        <Button variant={isPrivate ? 'secondary' : 'primary'} busy={busy} onClick={onRetry}>
          Neu laden
        </Button>
        <Button variant="ghost" onClick={onImport}>
          Selbst importieren
        </Button>
      </div>
      {openUrl.isError && (
        <ErrorText className="text-alarm">Der Browser lässt sich nicht öffnen: {errorMessage(openUrl.error)}</ErrorText>
      )}
    </EmptyState>
  )
}

export function ProblemBanner({ error, onImport }: { error: unknown; onImport: () => void }) {
  const { title, detail } = explain(error)
  return (
    <Rise role="alert" className="border-warn/30 bg-warn/10 mx-5 mb-3 flex items-center gap-2 rounded-lg border py-1.5 pr-1.5 pl-3 max-md:mx-4 max-md:flex-wrap">
      <TriangleAlert className="text-warn size-4 shrink-0" aria-hidden />
      <p className="min-w-0 flex-1">
        <strong className="font-medium">{title}.</strong>{' '}
        <span className="text-soft">
          {detail}
          Du siehst den letzten Stand.
        </span>
      </p>
      <Button className="touch:h-11! h-7! max-md:ml-6" onClick={onImport}>
        Selbst importieren
      </Button>
    </Rise>
  )
}
