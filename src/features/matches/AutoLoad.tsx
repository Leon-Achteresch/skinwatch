import { useQueryClient } from '@tanstack/react-query'
import { CloudDownload, ExternalLink, HardDrive, Power, ShieldCheck, TriangleAlert, Users } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Toggle } from '@/components/ui/Controls'
import { Spinner } from '@/components/ui/Motion'
import { Dialog, DialogHeader, useToast } from '@/components/ui/Overlay'
import { Group, Row, RowIcon } from '@/features/settings/Row'
import { Field, isAbout, SecretForm, useSecret } from '@/features/settings/secrets'
import { SteamConnect } from '@/features/settings/SteamConnect'
import { errorMessage, type MatchLoading } from '@/lib/api'
import { formatAgo } from '@/lib/format'
import { useAppState, useCommand, useMatchLoading } from '@/lib/queries'
import { MapThumb } from './Radar'

const CODES = 'https://help.steampowered.com/de/wizard/HelpWithGameIssue/?appid=730&issueid=128'

export function AutoLoad() {
  const { data } = useMatchLoading()
  const stop = useCommand('stop_match_loading')
  const toast = useToast()
  const [asking, setAsking] = useState(false)
  if (!data?.available) return null
  const change = (active: boolean) => {
    if (active) return setAsking(true)
    stop.mutate(undefined, {
      onSuccess: () => toast({ tone: 'info', text: 'Ausgeschaltet. Dein Zugangscode ist gelöscht.' }),
      onError: (error) => toast({ tone: 'error', text: errorMessage(error) }),
    })
  }
  return (
    <>
      <Group>
        <Row icon={CloudDownload} label="Neue Matches von selbst laden" hint={<Status loading={data} />}>
          {data.problem === 'access' && <Button onClick={() => setAsking(true)}>Code neu eingeben</Button>}
          <Toggle checked={data.active} disabled={stop.isPending} onChange={change} label="Neue Matches von selbst laden" />
        </Row>
      </Group>
      <Dialog open={asking} onClose={() => setAsking(false)} label="Neue Matches von selbst laden" className="w-[480px]">
        <DialogHeader title="Neue Matches von selbst laden" onClose={() => setAsking(false)} />
        <Start loading={data} onClose={() => setAsking(false)} />
      </Dialog>
    </>
  )
}

function Status({ loading: { active, loading, lookedAt, loaded, problem } }: { loading: MatchLoading }) {
  if (!active) return 'Der Server holt sie von Steam, auch wenn dein Computer aus ist.'
  if (problem === 'access') {
    return (
      <span role="status" className="text-warn">
        Steam nimmt deinen Zugangscode nicht mehr an.
      </span>
    )
  }
  return (
    <span role="status" className="flex items-center gap-1.5">
      {loading && <Spinner className="text-accent size-3" />}
      {loading
        ? 'Lädt gerade ein Match, das dauert etwa eine Minute.'
        : problem === 'steam'
          ? 'Steam antwortet gerade nicht. Skinwatch versucht es weiter.'
          : lookedAt === null
            ? 'Skinwatch sieht gleich zum ersten Mal nach.'
            : `Zuletzt nachgesehen ${formatAgo(lookedAt)}${loaded ? `, ${loaded} geladen` : ''}`}
    </span>
  )
}

function Start({ loading: { matches, replays }, onClose }: { loading: MatchLoading; onClose: () => void }) {
  const client = useQueryClient()
  const toast = useToast()
  const connected = !!useAppState().data?.account
  const browse = useCommand('open_url')
  const [access, setAccess] = useState('')
  const [code, setCode] = useState('')
  const [agreed, setAgreed] = useState(false)
  const start = useSecret('start_match_loading', (loading) => {
    client.setQueryData(['match-loading'], loading)
    onClose()
    toast({ tone: 'info', text: 'Läuft. Dein erstes Match kommt gleich.' })
  })
  const terms = [
    { icon: ShieldCheck, title: 'Nur deine Matches', text: 'Der Server fragt Steam mit deinem Zugangscode nach neuen Matches. Dein Passwort braucht er nie.' },
    { icon: Users, title: 'Auch Daten deiner Mitspieler', text: 'In der Auswertung stehen Name, Steam-ID und Wege aller Spieler. Nur du siehst sie.' },
    { icon: HardDrive, title: 'Nur die Auswertung bleibt', text: `Die Demo wird nie gespeichert. Du behältst ${matches} Matches, die neuesten ${replays} in 3D. Danach macht das älteste Platz.` },
    { icon: Power, title: 'Jederzeit aus', text: 'Dein Code ist dann sofort gelöscht. Deine Matches bleiben.' },
  ]
  return (
    <>
      <div className="space-y-4 p-4 pb-0">
        <div aria-hidden className="flex justify-center pt-1">
          {['de_mirage', 'de_inferno', 'de_nuke'].map((map, index) => (
            <motion.span
              key={map}
              initial={{ opacity: 0, y: -28, rotate: 0 }}
              animate={{ opacity: 1, y: index === 1 ? -4 : 4, rotate: (index - 1) * 9 }}
              transition={{ type: 'spring', bounce: 0.45, delay: 0.08 * index }}
              className="-mx-1.5"
            >
              <MapThumb map={map} className="border-surface size-14 border-2" />
            </motion.span>
          ))}
        </div>
        <ul className="space-y-2.5">
          {terms.map(({ icon, title, text }) => (
            <li key={title} className="flex gap-3">
              <RowIcon icon={icon} />
              <span className="min-w-0">
                <span className="block font-medium">{title}</span>
                <span className="text-soft block text-xs">{text}</span>
              </span>
            </li>
          ))}
        </ul>
        <p className="text-dim flex gap-2 text-xs">
          <TriangleAlert className="size-3.5 shrink-0 translate-y-0.5" aria-hidden />
          Skinwatch gehört nicht zu Valve. Es kann sein, dass Steam ein Match nicht herausgibt oder der Weg eines Tages nicht mehr geht.
        </p>
      </div>
      {connected ? (
        <SecretForm
          request={start}
          ready={agreed && !!access.trim() && !!code.trim()}
          action="Einschalten"
          onSubmit={() => start.mutate({ access: access.trim(), code: code.trim(), agreed })}
          onClose={onClose}
        >
          <Button className="w-full" onClick={() => browse.mutate({ url: CODES })}>
            <ExternalLink className="size-4" aria-hidden /> Beide Codes bei Steam öffnen
          </Button>
          <Field
            label="Zugangscode"
            placeholder="ABCD-EFGHJ-KLMN"
            aria-invalid={isAbout(start.error, 'invalid_access')}
            value={access}
            onChange={(event) => setAccess(event.target.value)}
          />
          <Field
            label="Match-Code"
            placeholder="CSGO-…"
            hint="Er steht auf derselben Seite. Ab diesem Match lädt Skinwatch alles."
            aria-invalid={isAbout(start.error, 'invalid_code')}
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <div className="flex items-center gap-3">
            <Toggle checked={agreed} onChange={setAgreed} label="Ich bin einverstanden" />
            <p className="text-soft text-xs">Ich bin einverstanden, dass Skinwatch meine Matches so lädt und auswertet.</p>
          </div>
        </SecretForm>
      ) : (
        <div className="p-4">
          <p className="mb-3 text-center font-medium">Verbinde zuerst dein Steam-Konto.</p>
          <SteamConnect />
        </div>
      )}
    </>
  )
}
