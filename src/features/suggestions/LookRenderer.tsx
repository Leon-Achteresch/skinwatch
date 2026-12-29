import { useEffect, useEffectEvent, useRef, useState } from 'react'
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
  const [losses, setLosses] = useState(0)
  useEffect(() => {
    const start = setTimeout(() => setStarted(true), START_AFTER_MS)
    return () => clearTimeout(start)
  }, [])
  const shots = started && isWide ? (looks ?? []).slice(0, LOOKS_WITH_PICTURES).flatMap(shotsOf) : []
  const next = shots.find(({ key }) => !done.includes(key))
  if (!next) return null
  const finish = () => setDone((all) => [...all, next.key])
  const lose = () => {
    finish()
    setLosses(losses + 1)
  }
  return <Camera key={losses} shot={next} onDone={finish} onLost={lose} />
}

function Camera({ shot, onDone, onLost }: { shot: Shot; onDone: () => void; onLost: () => void }) {
  const stage = useRef<StageHandle>(null)
  const [shown, setShown] = useState<string | null>(null)
  const { key, id, version, picture: weapon, scene } = shot
  const view = JSON.stringify(scene)
  const lose = useEffectEvent(onLost)
  useEffect(() => {
    const giveUp = setTimeout(() => lose(), GIVE_UP_MS)
    return () => clearTimeout(giveUp)
  }, [key])
  useEffect(() => {
    if (shown !== view) return
    const shoot = setTimeout(() => stage.current?.capture(), SETTLE_MS)
    return () => clearTimeout(shoot)
  }, [shown, view, key])
  return (
    <div aria-hidden inert data-camera className="pointer-events-none fixed bottom-0 left-0 -z-10 h-[540px] w-[960px] opacity-0">
      <SkinStage
        ref={stage}
        name={scene.name}
        options={scene.options}
        label="Bild für die KI"
        className="size-full"
        onShown={() => setShown(view)}
        onPicture={(picture) => void call('save_look_picture', { id, version, weapon, picture }).then(onDone, onDone)}
        onError={onLost}
      />
    </div>
  )
}
