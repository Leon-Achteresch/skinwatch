import type { MatchDetails } from '@/bindings/MatchDetails'

export function PlayerPicker({ details: { report, card }, value, onChange, all = false }: { details: MatchDetails; value: number | null; onChange: (player: number | null) => void; all?: boolean }) {
  return (
    <select
      aria-label="Spieler"
      value={value ?? ''}
      onChange={(event) => onChange(event.target.value === '' ? null : Number(event.target.value))}
      className="border-line bg-surface h-8 max-w-48 rounded-full border px-3 max-md:max-w-34 touch:h-11"
    >
      {(all || value === null) && <option value="">Alle Spieler</option>}
      {report.players.map(({ name, steamId }, index) => (
        <option key={steamId} value={index}>
          {index === card.me ? `${name} (du)` : name}
        </option>
      ))}
    </select>
  )
}
