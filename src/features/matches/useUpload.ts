import { useQueryClient } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import type { MatchCard } from '@/bindings/MatchCard'
import { errorMessage } from '@/lib/api'
import { useCommand } from '@/lib/queries'
import { readDemo } from './reader/readDemo'

export interface Upload {
  id: number
  name: string
  step: 'waiting' | 'open' | 'read' | 'save' | 'done' | 'failed'
  error?: string
}

export const STEPS: Record<Upload['step'], string> = {
  waiting: 'Wartet',
  open: 'Wird entpackt',
  read: 'Jede Kugel wird ausgewertet',
  save: 'Wird gespeichert',
  done: 'Fertig',
  failed: 'Ging nicht',
}
export const DEMO_FILES = '.dem,.bz2,.gz,.zst'

export function useUpload(onSaved: (card: MatchCard) => void) {
  const [uploads, setUploads] = useState<Upload[]>([])
  const save = useCommand('save_match')
  const client = useQueryClient()
  const queue = useRef(Promise.resolve())
  const nextId = useRef(0)
  const change = (id: number, part: Partial<Upload>) => setUploads((all) => all.map((each) => (each.id === id ? { ...each, ...part } : each)))
  const add = (files: Iterable<File>, reference: boolean) => {
    const wanted = [...files]
    for (const file of wanted) {
      const id = nextId.current++
      setUploads((all) => [...all, { id, name: file.name, step: 'waiting' }])
      queue.current = queue.current.then(async () => {
        try {
          const { report, replay } = await readDemo(file, (step) => change(id, { step }))
          change(id, { step: 'save' })
          const card = await save.mutateAsync({ match: { report, replay, playedAt: file.lastModified, reference, title: null } })
          client.removeQueries({ queryKey: ['replay', card.id] })
          change(id, { step: 'done' })
          setTimeout(() => setUploads((all) => all.filter((each) => each.id !== id)), 2_500)
          if (wanted.length === 1) onSaved(card)
        } catch (error) {
          change(id, { step: 'failed', error: errorMessage(error) })
        }
      })
    }
  }
  return { uploads, add, dismiss: (id: number) => setUploads((all) => all.filter((each) => each.id !== id)) }
}
