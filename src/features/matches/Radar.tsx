import { Map as MapIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx } from '@/lib/cx'
import { mapName, onRadar, useMapPicture, useMapPlace } from './maps'

export function Radar({ map, className, children }: { map: string; className?: string; children?: (at: (point: readonly number[]) => { left: string; top: string }) => ReactNode }) {
  const place = useMapPlace(map)
  const { data } = useMapPicture(map)
  return (
    <div className={cx('bg-canvas relative aspect-square overflow-hidden rounded-xl', className)}>
      {data ? <img src={data} alt={`Karte ${mapName(map)} von oben`} draggable={false} className="absolute inset-0 size-full object-cover" /> : <MapIcon className="text-idle absolute inset-0 m-auto size-8" aria-hidden />}
      {place &&
        children?.((point) => {
          const { left, top } = onRadar(place, point)
          return { left: `${left * 100}%`, top: `${top * 100}%` }
        })}
    </div>
  )
}

export function MapThumb({ map, className }: { map: string; className?: string }) {
  const { data } = useMapPicture(map)
  return (
    <span aria-hidden className={cx('bg-raised relative flex shrink-0 items-center justify-center overflow-hidden rounded-xl', className)}>
      {data ? <img src={data} alt="" draggable={false} className="size-full scale-125 object-cover" /> : <MapIcon className="text-idle size-5" />}
    </span>
  )
}
