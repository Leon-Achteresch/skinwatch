import { ArrowRight, Check, Lightbulb, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Burst } from '@/components/ui/Effects'
import { ErrorText, Reveal } from '@/components/ui/Motion'
import { cx } from '@/lib/cx'
import type { Scene } from '../model'

const CONFETTI = ['#b8f03c', '#ffffff', '#60a5fa']

export function Question({ scene, count, all, onDone }: { scene: Scene; count: number; all: number; onDone: () => void }) {
  const right = scene.better ?? ''
  const options = useMemo(() => {
    const [first = '', ...rest] = scene.wrong
    const place = Math.abs(Math.round(scene.tick)) % (scene.wrong.length + 1)
    const mixed = [first, ...rest]
    mixed.splice(place, 0, right)
    return mixed
  }, [scene, right])
  const [chosen, setChosen] = useState<string | null>(null)
  const isRight = chosen === right
  return (
    <motion.aside
      role="group"
      aria-label="Frage"
      initial={{ opacity: 0, y: 30, scale: 0.95 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 16 }}
      className="border-line bg-surface pointer-events-auto mx-auto w-[calc(100%-1.5rem)] max-w-140 rounded-2xl border p-4"
    >
      <p className="label-mono">
        Frage {Math.min(count + 1, all)} von {all}
      </p>
      <h2 className="mt-1 text-base font-semibold">Gleich passiert ein Fehler. Was ist hier besser?</h2>
      <ul className="mt-3 space-y-2">
        {options.map((option) => (
          <li key={option} className="relative">
            <motion.button
              type="button"
              disabled={chosen !== null}
              whileTap={{ scale: 0.98 }}
              onClick={() => setChosen(option)}
              className={cx(
                'flex w-full items-center gap-2.5 rounded-xl border px-3 py-2.5 text-left',
                chosen === null ? 'border-line hover:border-idle' : option === right ? 'border-accent bg-accent/10' : option === chosen ? 'border-warn' : 'border-line opacity-50',
              )}
            >
              <span className="flex-1">{option}</span>
              {chosen !== null && option === right && <Check className="text-accent size-4 shrink-0" aria-label="richtig" />}
              {chosen === option && !isRight && <X className="text-warn size-4 shrink-0" aria-label="falsch" />}
            </motion.button>
            {isRight && option === right && <Burst colors={CONFETTI} />}
          </li>
        ))}
      </ul>
      <Reveal show={chosen !== null}>
        <div className="flex items-end gap-4 pt-3 max-md:flex-col max-md:items-stretch">
          <div className="min-w-0 flex-1">
            {isRight ? <p className="font-semibold">Genau richtig.</p> : <ErrorText className="font-semibold">Merk dir das für das nächste Mal.</ErrorText>}
            <p className="text-soft mt-0.5 flex gap-2">
              <Lightbulb className="text-accent mt-0.5 size-4 shrink-0" aria-hidden /> {scene.title}: {scene.text}
            </p>
          </div>
          <Button variant="accent" onClick={onDone}>
            Szene ansehen <ArrowRight className="size-4" aria-hidden />
          </Button>
        </div>
      </Reveal>
    </motion.aside>
  )
}
