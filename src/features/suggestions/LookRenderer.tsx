import { useEffect, useRef, useState } from 'react'
import { SkinStage, type StageHandle } from '@/features/skin/SkinStage'
import { call } from '@/lib/api'
import { useMedia } from '@/lib/media'
import { useLooks } from '@/lib/queries'
import { type Shot, shotsOf } from './model'

const LOOKS_WITH_PICTURES = 8
const START_AFTER_MS = 2_500
const SETTLE_MS = 1_800
const GIVE_UP_MS = 30_000

export function LookRenderer() {
  const isWide = useMedia('(min-width: 48rem)')
  const looks = useLooks().data
  const [done, setDone] = useState<string[]>([])
  const [started, setStarted] = useState(false)
  useEffect(() => {
    const start = setTimeout(() => setStarted(true), START_AFTER_MS)
    return () => clearTimeout(start)
  }, [])
  const shots = started && isWide ? (looks ?? []).slice(0, LOOKS_WITH_PICTURES).flatMap(shotsOf) : []
  const next = shots.find(({ key }) => !done.includes(key))
  if (!next) return null
  return <Camera shot={next} onDone={() => setDone((all) => [...all, next.key])} />
}

function Camera({ shot, onDone }: { shot: Shot; onDone: () => void }) {
  const stage = useRef<StageHandle>(null)
  const [shown, setShown] = useState<string | null>(null)
  const { key, id, version, picture: weapon, scene } = shot
  const finish = useRef(onDone)
  useEffect(() => {
    finish.current = onDone
  })
  useEffect(() => {
    const giveUp = setTimeout(() => finish.current(), GIVE_UP_MS)
    return () => clearTimeout(giveUp)
  }, [key])
  useEffect(() => {
    if (shown !== key) return
    const shoot = setTimeout(() => stage.current?.capture(), SETTLE_MS)
    return () => clearTimeout(shoot)
  }, [shown, key])
  return (
    <div aria-hidden inert data-camera className="pointer-events-none fixed bottom-0 left-0 -z-10 h-[540px] w-[960px] opacity-0">
      <SkinStage
        ref={stage}
        name={scene.name}
        options={scene.options}
        label="Bild für die KI"
        className="size-full"
        onShown={() => setShown(key)}
        onPicture={(picture) => void call('save_look_picture', { id, version, weapon, picture }).then(onDone, onDone)}
        onError={onDone}
      />
    </div>
  )
}
