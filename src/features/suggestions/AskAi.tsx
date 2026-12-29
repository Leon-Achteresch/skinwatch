import { ArrowRight, Bot, Copy, Sparkles } from 'lucide-react'
import { motion } from 'motion/react'
import type { ViewProps } from '@/App'
import { Button } from '@/components/ui/Button'
import { Rise } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { useAccount } from '@/lib/queries'

const IDEAS = [
  { title: 'Handschuhe zum Messer', text: 'Such in Skinwatch Handschuhe, die zu meinem Messer passen, und probier sie mit meiner AWP an. Gib mir 3 zur Auswahl.' },
  { title: 'Ganzer Look mit Budget', text: 'Bau mir in Skinwatch einen Look in Schwarz und Pink für höchstens 300 €. Nimm eine Seite, auf der ich schon ein Konto habe.' },
  { title: 'Altes gegen Neues', text: 'Such in Skinwatch eine Seite, auf der ich verkaufen kann, was nicht zu meinem Look passt, und dafür kaufen kann, was noch fehlt.' },
  { title: 'Weiter verbessern', text: 'Lies in Skinwatch, was ich zu deinen Vorschlägen gesagt habe, und mach sie besser.' },
]

export function AskAi({ goTo }: Pick<ViewProps, 'goTo'>) {
  const toast = useToast()
  const devices = useAccount().data?.devices
  const isConnected = devices?.some(({ ai }) => ai)
  const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(
      () => toast({ tone: 'info', text: 'Kopiert. Füg es bei deiner KI ein.' }),
      () => toast({ tone: 'error', text: 'Kopieren ging nicht. Tipp den Satz selbst ab.' }),
    )
  return (
    <div>
      <ul className="grid gap-2 text-left md:grid-cols-2">
        {IDEAS.map(({ title, text }, index) => (
          <li key={title} className="flex">
            <Rise index={index} className="flex w-full">
              <motion.button
                type="button"
                onClick={() => void copy(text)}
                whileHover="hover"
                whileTap={{ scale: 0.98 }}
                className="border-line bg-surface hover:border-idle flex w-full flex-col gap-1.5 rounded-2xl border p-3.5 text-left"
              >
                <span className="flex w-full items-center gap-2 font-semibold">
                  <Sparkles className="text-accent size-3.5" aria-hidden />
                  <span className="min-w-0 flex-1 truncate">{title}</span>
                  <motion.span variants={{ hover: { rotate: -10, scale: 1.15 } }} className="text-dim flex">
                    <Copy className="size-3.5" aria-label="Kopieren" />
                  </motion.span>
                </span>
                <span className="text-soft text-xs">{text}</span>
              </motion.button>
            </Rise>
          </li>
        ))}
      </ul>
      {devices && !isConnected && (
        <Button variant="accent" className="mt-4" onClick={() => goTo('settings', 'ai')}>
          <Bot className="size-4" aria-hidden /> KI verbinden <ArrowRight className="size-3.5" aria-hidden />
        </Button>
      )}
    </div>
  )
}

export const AskAiDialog = ({ open, onClose, goTo }: { open: boolean; onClose: () => void } & Pick<ViewProps, 'goTo'>) => (
  <Dialog open={open} onClose={onClose} label="Frag deine KI" className="w-[620px]">
    <DialogHeader title="Frag deine KI" onClose={onClose} />
    <div className="p-4">
      <AskAi goTo={goTo} />
    </div>
  </Dialog>
)
