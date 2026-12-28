import { useCallback, useEffect, useState } from 'react'
import { flushSync } from 'react-dom'
import { host } from './platform'

const inBrowser = host !== 'tauri'
const layers: (() => void)[] = []
let correcting = false

const depth = (): number => history.state?.depth ?? 0

function align() {
  if (correcting || !inBrowser) return
  const missing = layers.length - depth()
  if (missing < 0) {
    correcting = true
    history.go(missing)
  }
  for (let count = 0; count < missing; count++) history.pushState({ depth: depth() + 1 }, '')
}

export function closeLayers() {
  if (!layers.length) return
  flushSync(() => {
    while (layers.length) layers.pop()!()
  })
}

export function openLayer(close: () => void): () => void {
  const layer = () => close()
  layers.push(layer)
  setTimeout(align)
  return () => {
    const index = layers.indexOf(layer)
    if (index >= 0) layers.splice(index, 1)
    setTimeout(align)
  }
}

if (inBrowser) {
  window.addEventListener('popstate', () => {
    if (correcting) correcting = false
    else while (layers.length > depth()) layers.pop()!()
    align()
  })
  align()
}

export function useViewInHistory<T extends string>(views: readonly T[], home: T) {
  const read = useCallback(() => views.find((view) => location.hash === `#${view}`), [views])
  const [view, setView] = useState(() => (inBrowser && read()) || home)

  useEffect(() => {
    if (!inBrowser) return
    const onPopState = () => {
      if (!location.hash || read()) setView(read() ?? home)
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [read, home])

  const show = useCallback(
    (next: T) => {
      setView(next)
      if (!inBrowser || next === (read() ?? home)) return
      history[depth() > 0 ? 'replaceState' : 'pushState']({ depth: 0 }, '', `#${next}`)
      setTimeout(align)
    },
    [read, home],
  )
  return [view, show] as const
}
