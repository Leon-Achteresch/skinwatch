import { Segmented } from '@/components/ui/Controls'

const MINUTES = ['5', '10', '15', '30', '60']

export function RefreshInterval({ minutes, onChange }: { minutes: number; onChange: (minutes: number) => void }) {
  return (
    <div className="flex shrink-0 [&>[role=radiogroup]]:bg-canvas">
      <Segmented
        label="Preise laden alle (Minuten)"
        value={String(minutes)}
        onChange={(value) => onChange(Number(value))}
        options={MINUTES.map((value) => ({ value, label: value }))}
      />
    </div>
  )
}
