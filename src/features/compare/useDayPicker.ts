import { type KeyboardEvent, type PointerEvent, useState } from 'react'

export function useDayPicker(days: number[], x: (day: number) => number, width: number) {
  const [picked, setPicked] = useState<number | null>(null)
  const found = picked === null ? -1 : days.indexOf(picked)
  const last = days.length - 1
  const index = found < 0 ? last : found
  const letGo = () => setPicked(null)
  return {
    index,
    isPicking: found >= 0,
    slider: {
      role: 'slider',
      tabIndex: 0,
      'aria-valuemin': 0,
      'aria-valuemax': last,
      'aria-valuenow': index,
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const box = event.currentTarget.getBoundingClientRect()
        const at = ((event.clientX - box.left) / box.width) * width
        setPicked(days.reduce((near, day) => (Math.abs(x(day) - at) < Math.abs(x(near) - at) ? day : near)))
      },
      onPointerLeave: letGo,
      onBlur: letGo,
      onKeyDown: (event: KeyboardEvent) => {
        const target = { ArrowLeft: index - 1, ArrowDown: index - 1, ArrowRight: index + 1, ArrowUp: index + 1, Home: 0, End: last }[event.key]
        if (target === undefined) return
        event.preventDefault()
        setPicked(days[Math.min(last, Math.max(0, target))]!)
      },
    } as const,
  }
}
