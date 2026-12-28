import { CircleAlert, Hammer } from 'lucide-react'
import type { BuildPlan } from '@/bindings/BuildPlan'
import type { ContractPick } from '@/bindings/ContractPick'
import { Button } from '@/components/ui/Button'
import { EmptyState, Skeleton } from '@/components/ui/Display'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { errorMessage } from '@/lib/api'
import { splitName } from '@/lib/format'
import { useBuildPlan } from '@/lib/insights'
import { Calculator } from './Calculator'
import { picksOf } from './model'

interface ContractDialogProps {
  open: boolean
  onClose: () => void
  start?: ContractPick[]
  goal?: string
}

export function ContractDialog({ open, onClose, start = [], goal }: ContractDialogProps) {
  return (
    <Dialog open={open} onClose={onClose} label="Trade-Up-Rechner" className="flex w-[940px] flex-col md:max-w-[calc(100%-2rem)]">
      <DialogHeader title={goal ? `${splitName(goal).title} selbst bauen` : 'Trade-Up-Rechner'} onClose={onClose} />
      {goal ? <Goal name={goal} /> : <Calculator start={start} />}
    </Dialog>
  )
}

function Goal({ name }: { name: string }) {
  const plan = useBuildPlan(name, true)
  if (plan.isPending) return <GoalSkeleton />
  if (plan.isError) {
    return (
      <EmptyState icon={<CircleAlert />} title="Ließ sich nicht berechnen" text={errorMessage(plan.error)}>
        <Button onClick={() => void plan.refetch()}>Nochmal versuchen</Button>
      </EmptyState>
    )
  }
  if (!plan.data) {
    return (
      <EmptyState
        icon={<Hammer />}
        title="Kein Vertrag bekannt"
        text="Für diesen Skin fehlen Preise der nötigen Skins, oder es gibt keinen Trade-Up dafür."
      />
    )
  }
  return <Calculator start={picksOf(plan.data.contract)} goal={{ name, ...costsOf(plan.data) }} />
}

const costsOf = ({ chance, costPerHitCents, buyCents }: BuildPlan) => ({ chance, costPerHitCents, buyCents })

const GoalSkeleton = () => (
  <div role="status" aria-label="Vertrag wird gerechnet" className="grid gap-4 p-4 md:grid-cols-2">
    <Skeleton className="h-64 rounded-2xl" />
    <Skeleton className="h-64 rounded-2xl" />
  </div>
)
