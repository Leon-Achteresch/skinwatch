import { ArrowRight, Bot } from 'lucide-react'
import { motion } from 'motion/react'
import type { ViewProps } from '@/App'
import { Rise } from '@/components/ui/Motion'
import { formatAgo } from '@/lib/format'
import { useAccount } from '@/lib/queries'

export function AiCard({ goTo }: Pick<ViewProps, 'goTo'>) {
  const account = useAccount().data
  if (!account) return null
  const [latest, ...others] = account.devices.filter(({ ai }) => ai).toSorted((a, b) => b.lastSeenAt - a.lastSeenAt)
  const more = others.length ? ` und ${others.length} mehr` : ''
  return (
    <Rise index={5} className="max-desk:order-5">
      <motion.button
        type="button"
        onClick={() => goTo('settings', 'ai')}
        whileHover="hover"
        whileTap={{ scale: 0.98 }}
        className="border-line bg-surface hover:border-idle flex w-full items-center gap-3 rounded-2xl border p-3.5 text-left"
      >
        <motion.span
          aria-hidden
          variants={{ hover: { rotate: -10, scale: 1.1 } }}
          className={latest ? 'bg-accent text-on-accent flex size-9 shrink-0 items-center justify-center rounded-xl' : 'bg-raised text-accent flex size-9 shrink-0 items-center justify-center rounded-xl'}
        >
          <Bot className="size-5" />
        </motion.span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold">{latest ? `${latest.name}${more}` : 'Verbinde deine KI'}</span>
          <span className="text-soft block text-xs">{latest ? `Zuletzt aktiv: ${formatAgo(latest.lastSeenAt)}` : 'Sie zieht dir Looks an und baut Loadouts'}</span>
        </span>
        <ArrowRight className="text-dim size-4 shrink-0" aria-hidden />
      </motion.button>
    </Rise>
  )
}
