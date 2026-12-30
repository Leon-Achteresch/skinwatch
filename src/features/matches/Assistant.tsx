import { Bot, Copy, Sparkles } from 'lucide-react'
import { motion } from 'motion/react'
import type { ViewProps } from '@/App'
import type { MatchCard } from '@/bindings/MatchCard'
import { Button } from '@/components/ui/Button'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { useAccount } from '@/lib/queries'
import { mapName } from './maps'

const ideasOf = ({ id, map, score }: MatchCard) => {
  const name = `${mapName(map)} ${score[0]}:${score[1]}`
  return [
    { title: 'Ganzes Match auswerten', text: `Sei mein CS2-Trainer. Werte in Skinwatch mein Match ${name} (id ${id}) aus, vergleich mich mit den Profis und speicher deine Auswertung.` },
    { title: 'Warum verloren?', text: `Welche 3 Runden haben mein Match ${name} (id ${id}) in Skinwatch entschieden, und was hätte ich dort anders machen sollen?` },
    { title: 'Muster finden', text: 'Such in Skinwatch in allen meinen Matches nach Orten und Situationen, in denen ich immer wieder sterbe. Gib mir einen Trainingsplan für diese Woche.' },
    { title: 'Granaten lernen', text: `Zeig mir aus Skinwatch 3 Granaten, die Profis auf ${mapName(map)} werfen und ich noch nicht, mit Befehl zum Üben.` },
  ]
}

export function Assistant({ card, open, onClose, goTo }: { card: MatchCard; open: boolean; onClose: () => void } & Pick<ViewProps, 'goTo'>) {
  const toast = useToast()
  const devices = useAccount().data?.devices
  const isConnected = devices?.some(({ ai }) => ai)
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast({ tone: 'info', text: 'Kopiert. Füg es bei deiner KI ein.' }),
      () => toast({ tone: 'error', text: 'Kopieren ging nicht. Tipp den Satz selbst ab.' }),
    )
  return (
    <Dialog open={open} onClose={onClose} label="KI-Trainer" className="w-[560px]">
      <DialogHeader
        title={
          <span className="flex items-center gap-2">
            <Bot className="text-accent size-4" aria-hidden /> KI-Trainer
          </span>
        }
        onClose={onClose}
      />
      <div className="space-y-3 overflow-y-auto p-4">
        <p className="text-soft">Tipp auf eine Frage und füg sie in Claude, Codex oder Cursor ein. Die Antwort erscheint hier im Match und in der 3D-Ansicht.</p>
        <ul className="space-y-2">
          {ideasOf(card).map(({ title, text }) => (
            <li key={title}>
              <motion.button type="button" whileTap={{ scale: 0.98 }} onClick={() => void copy(text)} className="border-line bg-surface hover:border-idle flex w-full flex-col gap-1 rounded-2xl border p-3.5 text-left">
                <span className="flex w-full items-center gap-2 font-semibold">
                  <Sparkles className="text-accent size-3.5" aria-hidden />
                  <span className="flex-1">{title}</span>
                  <Copy className="text-dim size-3.5" aria-label="Kopieren" />
                </span>
                <span className="text-soft text-xs">{text}</span>
              </motion.button>
            </li>
          ))}
        </ul>
        {devices && !isConnected && (
          <Button variant="accent" onClick={() => goTo('settings', 'ai')}>
            <Bot className="size-4" aria-hidden /> KI verbinden
          </Button>
        )}
      </div>
    </Dialog>
  )
}
