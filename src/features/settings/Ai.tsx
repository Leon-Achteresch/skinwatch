import { useQueryClient } from '@tanstack/react-query'
import { Ban, Bot, Check, ChevronRight, Copy, Eye, Hammer, type LucideIcon, MessageCircle } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { type ReactNode, useState } from 'react'
import { Button, IconButton } from '@/components/ui/Button'
import { Card } from '@/components/ui/Display'
import { Dots } from '@/components/ui/Effects'
import { ErrorText, ListRow, Rise, Spinner } from '@/components/ui/Motion'
import { useToast } from '@/components/ui/Overlay'
import { type Device, errorMessage } from '@/lib/api'
import { formatAgo } from '@/lib/format'
import { useAccount, useCommand } from '@/lib/queries'
import { AI_CLIENTS, type AiClient, iconOfClient } from './aiClients'
import { Loaded } from './Loaded'
import { Group } from './Row'
import { useSecret } from './secrets'
import { SignOutRow } from './SignOutRow'

const PROMPTS = [
  'Bau mir ein grünes Loadout für 200 € und speicher es in Skinwatch.',
  'Such drei Trade-Ups bis 20 € Einsatz und erklär mir das Risiko.',
  'Welche meiner Skins soll ich jetzt verkaufen und wo?',
]

const RULES: { icon: LucideIcon; tone: string; title: string; lines: string[] }[] = [
  { icon: Eye, tone: 'text-accent', title: 'Ansehen', lines: ['Inventar und Depotwert', 'Preise, Trends, Schnäppchen', 'Listen, Loadouts, Trade-Ups, Kisten'] },
  { icon: Hammer, tone: 'text-accent', title: 'Anlegen und löschen', lines: ['Loadouts', 'Trade-Ups', 'Beobachtete Skins'] },
  { icon: Ban, tone: 'text-warn', title: 'Niemals', lines: ['Kaufen, verkaufen, tauschen', 'E-Mail oder Passwort sehen', 'Einstellungen ändern'] },
]

interface Created {
  client: AiClient
  token: string
}

export function Ai() {
  const account = useAccount()
  const [created, setCreated] = useState<Created | null>(null)
  return (
    <Loaded query={account}>
      {({ url, devices }) => {
        const connected = devices.filter(({ ai }) => ai).toSorted((a, b) => b.lastSeenAt - a.lastSeenAt)
        return (
          <>
            {created ? <Setup {...created} url={`${url}/mcp`} onDone={() => setCreated(null)} /> : <Connect onCreated={setCreated} />}
            {connected.length > 0 && (
              <Group title="Verbunden" index={1} note="Trennst du eine KI, gilt ihr Schlüssel sofort nicht mehr. Was sie gebaut hat, bleibt.">
                <ul aria-label="Verbundene KIs" className="divide-line divide-y">
                  <AnimatePresence initial={false}>
                    {connected.map((device) => (
                      <Connected key={device.id} device={device} />
                    ))}
                  </AnimatePresence>
                </ul>
              </Group>
            )}
            <Prompts />
            <Rules />
          </>
        )
      }}
    </Loaded>
  )
}

function Connect({ onCreated }: { onCreated: (created: Created) => void }) {
  const cache = useQueryClient()
  const [wanted, setWanted] = useState<AiClient | null>(null)
  const create = useSecret('create_ai_key', ({ token, account }) => {
    cache.setQueryData(['account'], account)
    onCreated({ client: wanted!, token })
  })
  const connect = (client: AiClient) => {
    setWanted(client)
    create.mutate({ name: client.name })
  }
  return (
    <Rise>
      <Card className="relative isolate overflow-hidden">
        <Dots className="text-accent -z-10 opacity-30 [mask-image:radial-gradient(60%_60%_at_100%_0%,#000,transparent)]" />
        <div className="flex items-start gap-3.5 p-4 pb-3">
          <motion.span
            aria-hidden
            initial={{ rotate: -14, scale: 0.8 }}
            animate={{ rotate: -5, scale: 1 }}
            transition={{ type: 'spring', visualDuration: 0.5, bounce: 0.5 }}
            className="bg-accent text-on-accent flex size-11 shrink-0 items-center justify-center rounded-2xl"
          >
            <Bot className="size-6" />
          </motion.span>
          <div className="min-w-0">
            <h3 className="text-base font-semibold">Lass deine KI mitrechnen</h3>
            <p className="text-soft">Sie sieht dann dein Inventar und alle Preise und baut dir Loadouts und Trade-Ups. Welche benutzt du?</p>
          </div>
        </div>
        <ul className="grid gap-2 p-4 pt-1 min-[440px]:grid-cols-2">
          {AI_CLIENTS.map((client) => (
            <li key={client.name}>
              <motion.button
                type="button"
                disabled={create.isPending}
                aria-label={`${client.name} verbinden`}
                onClick={() => connect(client)}
                whileTap={{ scale: 0.97 }}
                className="border-line bg-canvas hover:border-accent flex w-full items-center gap-3 rounded-xl border p-3 text-left disabled:opacity-60"
              >
                <client.icon className="text-soft size-5 shrink-0" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{client.name}</span>
                  <span className="text-dim block truncate text-xs">{client.hint}</span>
                </span>
                {create.isPending && wanted === client ? <Spinner className="size-4" /> : <ChevronRight className="text-dim size-4" aria-hidden />}
              </motion.button>
            </li>
          ))}
        </ul>
        {create.error != null && <ErrorText className="text-alarm px-4 pb-4">{errorMessage(create.error)}</ErrorText>}
        <p className="text-dim border-line border-t px-4 py-3 text-xs">
          Die KI schickt an ihren Anbieter, was sie hier liest. Claude und ChatGPT im Browser oder auf dem Handy gehen noch nicht.
        </p>
      </Card>
    </Rise>
  )
}

function Setup({ client, token, url, onDone }: Created & { url: string; onDone: () => void }) {
  const text = client.setup(url, token)
  return (
    <Rise key={client.name}>
      <Card className="space-y-4 p-4">
        <div className="flex items-center gap-3">
          <span className="bg-accent text-on-accent flex size-9 shrink-0 items-center justify-center rounded-xl">
            <client.icon className="size-4.5" aria-hidden />
          </span>
          <h3 className="text-base font-semibold">{client.name} ist fast verbunden</h3>
        </div>
        <ol className="space-y-3">
          <Step number={1}>{client.place}</Step>
          <Step number={2}>Frag deine KI: „Was liegt in meinem Skinwatch-Inventar?“</Step>
        </ol>
        <pre className="border-line bg-canvas overflow-x-auto rounded-xl border p-3.5 font-mono text-xs leading-5 break-all whitespace-pre-wrap select-text">{text}</pre>
        <p role="status" className="text-warn text-xs">
          Der Schlüssel darin steht nur jetzt hier. Gib ihn niemandem, er öffnet deine Listen.
        </p>
        <div className="flex justify-end gap-2 max-md:flex-col-reverse">
          <Button onClick={onDone}>Fertig</Button>
          <CopyButton text={text} />
        </div>
      </Card>
    </Rise>
  )
}

const Step = ({ number, children }: { number: number; children: ReactNode }) => (
  <li className="flex gap-3">
    <span aria-hidden className="bg-raised money flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold">
      {number}
    </span>
    <span className="min-w-0 break-words">{children}</span>
  </li>
)

function useCopy() {
  const toast = useToast()
  const [copied, setCopied] = useState<string | null>(null)
  const copy = (text: string) =>
    void navigator.clipboard.writeText(text).then(
      () => setCopied(text),
      () => toast({ tone: 'error', text: 'Nicht kopiert. Markier den Text und kopier ihn selbst.' }),
    )
  return { copied, copy }
}

function CopyButton({ text }: { text: string }) {
  const { copied, copy } = useCopy()
  return (
    <Button autoFocus variant="primary" onClick={() => copy(text)}>
      {copied ? <Check className="size-3.5" aria-hidden /> : <Copy className="size-3.5" aria-hidden />}
      {copied ? 'Kopiert' : 'Kopieren'}
    </Button>
  )
}

function Connected({ device: { id, name, createdAt, lastSeenAt } }: { device: Device }) {
  const remove = useCommand('remove_device')
  return (
    <ListRow>
      <SignOutRow
        icon={iconOfClient(name)}
        label={name}
        hint={lastSeenAt > createdAt ? `Zuletzt aktiv: ${formatAgo(lastSeenAt)}` : `Schlüssel erstellt: ${formatAgo(createdAt)}`}
        name={`${name} trennen`}
        action="Trennen"
        failed="Nicht getrennt"
        warning="Sie kommt danach nicht mehr an deine Daten"
        busy={remove.isPending}
        done={`${name} ist getrennt`}
        signOut={() => remove.mutateAsync({ id })}
      />
    </ListRow>
  )
}

function Prompts() {
  const { copied, copy } = useCopy()
  return (
    <Group title="Frag sie zum Beispiel" index={2}>
      <ul className="divide-line divide-y">
        {PROMPTS.map((prompt) => (
          <li key={prompt} className="flex min-h-12 items-center gap-3 py-2 pr-2.5 pl-4">
            <MessageCircle className="text-dim size-4 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1 select-text">{prompt}</span>
            <IconButton label={copied === prompt ? 'Kopiert' : 'Frage kopieren'} onClick={() => copy(prompt)}>
              {copied === prompt ? <Check className="text-accent" /> : <Copy />}
            </IconButton>
          </li>
        ))}
      </ul>
    </Group>
  )
}

const Rules = () => (
  <Rise index={3}>
    <h3 className="label-mono mb-2 px-1">Das darf sie, das nicht</h3>
    <ul className="grid gap-3 min-[520px]:grid-cols-3">
      {RULES.map(({ icon: Icon, tone, title, lines }) => (
        <li key={title} className="flex">
          <Card className="w-full p-4">
            <h4 className="flex items-center gap-2 font-medium">
              <Icon className={`${tone} size-4`} aria-hidden />
              {title}
            </h4>
            <ul className="text-soft mt-2 space-y-1 text-xs">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </Card>
        </li>
      ))}
    </ul>
  </Rise>
)
