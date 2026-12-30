import { BellRing, Bot, CircleUserRound, Clapperboard, Crosshair, Download, Fingerprint, Flame, Gem, Hammer, House, LayoutDashboard, ListChecks, LockKeyholeOpen, type LucideIcon, MousePointerClick, PackageOpen, Palette, PanelLeft, Repeat2, ShieldCheck, SlidersHorizontal, Sparkles, Sticker, Store, SunMoon, Swords, Target, ThumbsUp, Trophy, UserCheck, ZoomIn } from 'lucide-react'
import { motion } from 'motion/react'
import { useEffect, useSyncExternalStore } from 'react'
import { Dots } from '@/components/ui/Effects'
import { Rise } from '@/components/ui/Motion'
import { Dialog, DialogHeader } from '@/components/ui/Overlay'
import { cx } from '@/lib/cx'

const RELEASES: { version: string; news: { icon: LucideIcon; title: string; text: string }[] }[] = [
  {
    version: '0.10.0',
    news: [
      { icon: Crosshair, title: 'In 3D wie in CS2', text: 'Echte Waffen mit euren Skins, echte Figuren, Messer und Handschuhe, dazu dein Fadenkreuz und dein Rückstoß aus der Demo.' },
      { icon: Clapperboard, title: 'Deine Highlights als Film', text: 'Ein Klick, und deine besten Szenen laufen hintereinander, der letzte Kill in Zeitlupe.' },
      { icon: ThumbsUp, title: 'Gut und schlecht sofort sehen', text: 'Bei jeder Szene steht, was gut oder schlecht war und wie viele Prozent Siegchance es ausmachte. Dein Gegner trägt einen roten Ring.' },
      { icon: ZoomIn, title: 'Anhalten, zoomen, umsehen', text: 'Halt das Match an, geh Bild für Bild weiter, zoom heran oder flieg von dieser Stelle los.' },
      { icon: Flame, title: 'Rauch, Feuer und Explosionen', text: 'Kugeln reißen Löcher in den dichten Rauch. Mündungsfeuer, Flammen und Explosionen sind die echten.' },
    ],
  },
  {
    version: '0.8.1',
    news: [{ icon: Download, title: 'Matches kommen von selbst', text: 'Hol sie in der Mac-App einmal von Steam. Danach lädt Skinwatch neue Matches von selbst, fünf gleichzeitig. Fertige kannst du sofort öffnen.' }],
  },
  {
    version: '0.8.0',
    news: [
      { icon: Swords, title: 'Deine Matches in 3D', text: 'Zieh eine Demo hinein. Du siehst jeden Fehler als Szene, von oben oder aus den Augen jedes Spielers.' },
      { icon: Target, title: 'Dein Trainingsplan', text: 'Noten für Zielen, Stellung und Granaten, mit Übungen. Im Übungsmodus fragt dich Skinwatch vor jedem Fehler.' },
      { icon: Trophy, title: 'Du gegen die Profis', text: 'Wo sie stehen und welche Granaten sie werfen, mit Befehl zum Nachmachen.' },
      { icon: Bot, title: 'Deine KI als Trainer', text: 'Sie liest deine Matches und hängt Notizen an die genaue Stelle.' },
    ],
  },
  {
    version: '0.7.1',
    news: [
      { icon: Repeat2, title: 'Direkt tauschen', text: '„Alles auf einer Seite“ zeigt jetzt auch Tauschseiten: deine Skins rein, der neue Skin raus.' },
      { icon: Palette, title: 'Farben, die wirklich passen', text: 'Vorschläge treffen den Farbton besser. Ruhige Skins kommen zu ruhigen, bunte zu bunten.' },
      { icon: Fingerprint, title: 'Dein echtes Stück', text: 'Schlägt die KI einen Skin vor, den du hast, siehst du ihn mit deinem Float, Muster und deinen Stickern.' },
    ],
  },
  {
    version: '0.7.0',
    news: [
      { icon: MousePointerClick, title: 'Ein Klick zeigt dein Stück', text: 'Im Inventar siehst du sofort Float, Sticker, Kaufpreis und den besten Verkauf für genau diesen Skin.' },
      { icon: Sticker, title: 'Sticker schon im kleinen Bild', text: 'Jede Vorschau zeigt, was auf deinem Skin klebt, auch im Tauschplan und in den Alarmen.' },
      { icon: Sparkles, title: 'Ruhiger und lebendiger', text: 'Weniger auf jeder Seite, Nebensachen einen Klick entfernt. Bilder fliegen mit, Zahlen rollen.' },
      { icon: ListChecks, title: 'Schritte abhaken', text: 'Im Tauschplan hakst du ab, was erledigt ist, und siehst, was als Nächstes kommt.' },
    ],
  },
  {
    version: '0.6.0',
    news: [
      { icon: ThumbsUp, title: 'Vorschläge deiner KI', text: 'Sie zeigt dir ganze Looks als Bild. Du sagst Daumen hoch oder runter, und sie macht den nächsten besser.' },
      { icon: UserCheck, title: 'Deine Konten zuerst', text: 'Kreuz an, wo du schon ein Konto hast. Diese Seiten kommen dann vorne.' },
      { icon: Store, title: 'Alles auf einer Seite', text: 'Skinwatch sucht dir die Seite, auf der Verkauf und Kauf zusammen klappen.' },
    ],
  },
  {
    version: '0.5.0',
    news: [
      { icon: Gem, title: 'Einzelne Stücke von CSFloat', text: 'Auf jeder Skin-Seite: niedrigster Float, bestes Angebot, Muster, Fade und Blue Gem. Dazu die letzten Verkäufe.' },
      { icon: SlidersHorizontal, title: 'Genau suchen', text: 'Float von bis, Muster und Höchstpreis eingrenzen, dann das Stück in 3D oder als Foto ansehen.' },
      { icon: Sticker, title: 'Sticker und Namensschilder', text: 'Jede Vorschau zeigt dein Stück mit Stickern, Anhänger und Namensschild. In 3D kleben sie auf der Waffe.' },
    ],
  },
  {
    version: '0.4.0',
    news: [
      { icon: LayoutDashboard, title: 'Dashboard', text: 'Depot, Positionen, beobachtete Skins und lohnende Trade-Ups auf einer Seite.' },
      { icon: Hammer, title: 'Trade-Ups', text: 'Eigene Seite mit Rechner. Sie zeigt dir, was sich gerade lohnt, und merkt sich deine Ideen.' },
      { icon: PackageOpen, title: 'Kisten', text: 'Was jede Kiste im Schnitt zurückgibt, gerechnet mit Steam-Preisen oder mit allen Märkten.' },
      { icon: Bot, title: 'KI-Zugang', text: 'Claude Code, Codex oder Cursor sehen dein Inventar und bauen dir Loadouts und Trade-Ups.' },
      { icon: PanelLeft, title: 'Aufgeräumtes Menü', text: 'Alles zum Handeln liegt zusammen, alles zur Ausrüstung auch.' },
      { icon: LockKeyholeOpen, title: 'Gesperrte Skins im Browser', text: 'Skins mit Handelssperre holst du jetzt auch ohne Mac-App dazu.' },
    ],
  },
  {
    version: '0.3.0',
    news: [
      { icon: House, title: 'Startseite', text: 'Das Wichtigste auf einen Blick, gleich beim Öffnen.' },
      { icon: CircleUserRound, title: 'Dein Profil', text: 'Mit Name, Bild und Abzeichen. Als Bild geht auch dein Lieblings-Skin.' },
      { icon: ShieldCheck, title: 'Konto und Sicherheit', text: 'Passwort ändern, Wiederherstellungscode, Geräte abmelden, Daten mitnehmen oder alles löschen.' },
      { icon: SunMoon, title: 'Heller Modus', text: 'Dunkel, hell oder so, wie dein Gerät es gerade macht.' },
      { icon: BellRing, title: 'Als App installieren', text: 'Skinwatch liegt dann zwischen deinen Apps und schickt dir Mitteilungen, auch aufs Handy.' },
    ],
  },
  {
    version: '0.2.0',
    news: [
      { icon: Download, title: 'Updates von selbst', text: 'Die Mac-App lädt neue Versionen allein. Du startest nur noch neu.' },
      { icon: LockKeyholeOpen, title: 'Gesperrte Skins', text: 'Skins mit Handelssperre holst du in der Mac-App über ein Steam-Fenster dazu.' },
    ],
  },
]

const LATEST = RELEASES[0]!
const KEY = 'skinwatch.news'
const listeners = new Set<() => void>()
const isFresh = () => localStorage.getItem(KEY) !== LATEST.version

function markRead() {
  localStorage.setItem(KEY, LATEST.version)
  for (const listener of listeners) listener()
}

function follow(onChange: () => void) {
  listeners.add(onChange)
  return () => listeners.delete(onChange)
}

export const useNews = () => ({ fresh: useSyncExternalStore(follow, isFresh), markRead })

export function NewsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  useEffect(() => {
    if (open) markRead()
  }, [open])
  return (
    <Dialog open={open} onClose={onClose} label="Neuigkeiten" className="flex w-[480px] flex-col">
      <DialogHeader title="Neuigkeiten" onClose={onClose} />
      <div className="min-h-0 flex-1 space-y-7 overflow-y-auto p-4 pb-6 max-md:max-h-[76dvh]">
        <Fan />
        {RELEASES.map(({ version, news }, release) => (
          <section key={version} aria-labelledby={`news-${version}`}>
            <h3 id={`news-${version}`} className={release ? 'label-mono' : 'text-xl font-semibold tracking-tight'}>
              {release ? 'Version' : 'Neu in'} {version}
            </h3>
            <ul className="mt-4 space-y-4">
              {news.map(({ icon: Icon, title, text }, index) => (
                <li key={title}>
                  <Rise index={index + 3} className="flex gap-3">
                    <span className="bg-raised flex size-9 shrink-0 items-center justify-center rounded-xl">
                      <Icon className={cx('size-4.5', !release && 'text-accent')} aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block font-medium">{title}</span>
                      <span className="text-soft block">{text}</span>
                    </span>
                  </Rise>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </Dialog>
  )
}

const MIDDLE = (LATEST.news.length - 1) / 2

const Fan = () => (
  <div aria-hidden className="border-line bg-canvas relative isolate flex h-36 items-center justify-center overflow-hidden rounded-2xl border">
    <span className="absolute inset-0 -z-10 opacity-25 [background:radial-gradient(60%_90%_at_50%_110%,var(--color-accent),transparent)]" />
    <Dots className="text-dim -z-10 opacity-40 [mask-image:radial-gradient(closest-side,#000,transparent)]" />
    {LATEST.news.map(({ icon: Icon, title }, index) => {
      const offset = index - MIDDLE
      return (
        <motion.span
          key={title}
          initial={{ opacity: 0, x: offset * -44, y: 40, rotate: 0 }}
          animate={{ opacity: 1, x: 0, y: offset ** 2 * 5, rotate: offset * 8 }}
          transition={{ type: 'spring', visualDuration: 0.55, bounce: 0.4, delay: 0.1 + Math.abs(offset) * 0.05 }}
          style={{ zIndex: LATEST.news.length - Math.abs(offset) }}
          className={cx(
            'border-line -mx-1 flex size-15 items-center justify-center rounded-2xl border max-[359px]:size-12',
            index === Math.floor(MIDDLE) ? 'bg-accent text-on-accent' : 'bg-surface text-soft',
          )}
        >
          <Icon className="size-6" />
        </motion.span>
      )
    })}
  </div>
)
