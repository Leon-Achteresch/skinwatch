import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, Skeleton } from '@/components/ui/Display'
import { errorMessage, type Legal } from '@/lib/api'
import { useLegal } from '@/lib/queries'

export const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="text-soft mt-12 space-y-4 text-pretty md:mt-14">
    <h2 className="text-ink text-xl font-semibold tracking-tight">{title}</h2>
    {children}
  </section>
)

const EMAIL = /([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/

const withLinks = (text: string) =>
  text.split(EMAIL).map((part, index) =>
    index % 2 ? (
      <a key={index} href={`mailto:${part}`} className="text-ink underline underline-offset-3">
        {part}
      </a>
    ) : (
      part
    ),
  )

export function OperatorText({ part }: { part: keyof Legal }) {
  const { data, error, isError, isFetching, refetch } = useLegal()
  if (isError) {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-4">
        <p>{errorMessage(error)}</p>
        <Button busy={isFetching} onClick={() => void refetch()}>
          Neu laden
        </Button>
      </div>
    )
  }
  if (!data) {
    return (
      <div role="status" aria-label="Angaben werden geladen">
        <Skeleton className="h-28 rounded-2xl!" />
      </div>
    )
  }
  return (
    <Card className="text-ink p-5 break-words whitespace-pre-line md:p-6">
      {data[part].trim() ? withLinks(data[part].trim()) : <span className="text-soft">Der Betreiber hat noch nichts hinterlegt.</span>}
    </Card>
  )
}
