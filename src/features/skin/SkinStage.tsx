import { useQuery } from '@tanstack/react-query'
import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, type Ref, useEffect, useEffectEvent, useImperativeHandle, useRef, useState } from 'react'
import { Spinner } from '@/components/ui/Motion'
import { call } from '@/lib/api'
import { cx } from '@/lib/cx'
import { host } from '@/lib/platform'

const NO_OPTIONS: Record<string, string> = {}
const LINK_MINUTES = 30
const START_LIMIT_MS = 25_000
const FORWARDED_KEYS = ['Escape', 'ArrowLeft', 'ArrowRight']

export interface StageHandle {
  inspect: () => void
  resetView: () => void
  capture: () => void
}

interface StageProps {
  name: string
  options?: Record<string, string>
  picture?: ReactNode
  label?: string
  className?: string
  onReady?: (ready: boolean) => void
  onError?: () => void
  onShown?: (name: string) => void
  onPicture?: (picture: string) => void
  ref?: Ref<StageHandle>
}

type Message = { type?: unknown; id?: unknown; key?: unknown; data?: unknown }

const useViewerLink = () =>
  useQuery({
    queryKey: ['viewer-link'],
    queryFn: async () => {
      const { url } = await call('viewer_link')
      return host === 'http' ? new URL(new URL(url).pathname, location.origin).href : url
    },
    staleTime: LINK_MINUTES * 60_000,
  })

export function SkinStage({ name, options = NO_OPTIONS, picture, label = 'Drehbare 3D-Ansicht', className, onReady, onError, onShown, onPicture, ref }: StageProps) {
  const link = useViewerLink()
  const frame = useRef<HTMLIFrameElement>(null)
  const losses = useRef(0)
  const [address, setAddress] = useState(link.data)
  const [startedAt, setStartedAt] = useState(0)
  const [broken, setBroken] = useState(false)
  const [shown, setShown] = useState<{ name: string; wanted: string; failed: boolean } | null>(null)
  const restart = () => {
    setStartedAt(0)
    setShown(null)
  }
  if (address !== link.data) {
    setAddress(link.data)
    restart()
  }
  const unusable = (link.isError && !link.data) || broken
  const failed = unusable || (shown?.failed === true && shown.name === name)
  const ready = shown?.failed === false && !unusable
  const wanted = JSON.stringify(options)
  const loading = !failed && (shown?.name !== name || shown.wanted !== wanted)

  const send = useEffectEvent((message: object) => {
    if (link.data) frame.current?.contentWindow?.postMessage(message, new URL(link.data).origin)
  })
  const receive = useEffectEvent(({ source, data }: MessageEvent<Message | null>) => {
    const view = frame.current
    if (!view || source !== view.contentWindow) return
    if (data?.type === 'cs3d:ready') setStartedAt(performance.now())
    if (data?.type === 'cs3d:loaded' && data.id === name) setShown({ name, wanted, failed: false })
    if (data?.type === 'cs3d:error' && data.id === name) setShown({ name, wanted, failed: true })
    if (data?.type === 'cs3d:error' && data.id === null) setBroken(true)
    if (data?.type === 'cs3d:picture' && data.id === name && typeof data.data === 'string') onPicture?.(data.data)
    if (data?.type === 'cs3d:lost') {
      losses.current += 1
      if (losses.current > 1) setBroken(true)
      else restart()
    }
    if (data?.type === 'cs3d:key' && FORWARDED_KEYS.includes(String(data.key))) {
      const event = new KeyboardEvent('keydown', { key: String(data.key), bubbles: true, cancelable: true })
      if (view.dispatchEvent(event) && data.key === 'Escape') {
        view.closest('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
      }
    }
  })
  const report = useEffectEvent((isReady: boolean, hasFailed: boolean) => {
    onReady?.(isReady)
    if (hasFailed) onError?.()
  })

  useEffect(() => {
    window.addEventListener('message', receive)
    return () => window.removeEventListener('message', receive)
  }, [])
  useEffect(() => {
    if (startedAt) send({ type: 'cs3d:load', id: name, name, options: JSON.parse(wanted) })
  }, [startedAt, name, wanted])
  useEffect(() => {
    if (!link.data || startedAt) return
    const limit = setTimeout(() => setBroken(true), START_LIMIT_MS)
    return () => clearTimeout(limit)
  }, [link.data, startedAt])
  useEffect(() => report(ready, failed), [ready, failed])
  const settled = ready && !loading
  const tell = useEffectEvent(() => onShown?.(name))
  useEffect(() => {
    if (settled) tell()
  }, [settled, name, wanted])
  useImperativeHandle(ref, () => ({
    inspect: () => send({ type: 'cs3d:inspect' }),
    resetView: () => send({ type: 'cs3d:reset' }),
    capture: () => send({ type: 'cs3d:capture', id: name }),
  }), [name])

  return (
    <div className={cx('relative overflow-hidden', className)}>
      {link.data && !unusable && (
        <iframe ref={frame} src={link.data} title={label} className={cx('absolute inset-0 size-full border-0', (!ready || failed) && 'invisible')} />
      )}
      <AnimatePresence initial={false}>
        {(!ready || failed) && (
          <motion.div key="picture" exit={{ opacity: 0 }} transition={{ duration: 0.35 }} className="pointer-events-none absolute inset-0">
            {picture}
          </motion.div>
        )}
      </AnimatePresence>
      {loading && (
        <motion.span
          role="status"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1, transition: { delay: 0.4 } }}
          className="bg-surface/90 text-soft pointer-events-none absolute bottom-3 left-3 flex h-7 items-center gap-1.5 rounded-full px-2.5 text-xs"
        >
          <Spinner className="size-3.5" /> 3D wird geladen
        </motion.span>
      )}
    </div>
  )
}
