import type { UseQueryResult } from '@tanstack/react-query'
import { TriangleAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/Button'
import { Card, EmptyState, Skeleton } from '@/components/ui/Display'
import { errorMessage } from '@/lib/api'

export function Loaded<T>({ query, children }: { query: UseQueryResult<T>; children: (data: T) => ReactNode }) {
  if (query.data !== undefined) return children(query.data)
  if (query.isPending) {
    return (
      <div role="status" aria-label="Einstellungen werden geladen">
        <Skeleton className="h-36 rounded-2xl!" />
      </div>
    )
  }
  return (
    <Card>
      <EmptyState icon={<TriangleAlert />} title="Einstellungen nicht geladen" text={errorMessage(query.error)}>
        <Button variant="primary" busy={query.isFetching} onClick={() => void query.refetch()}>
          Neu laden
        </Button>
      </EmptyState>
    </Card>
  )
}
