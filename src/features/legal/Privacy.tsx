import { Bell, Bot, Boxes, CloudDownload, Globe, KeyRound, List, type LucideIcon, Mail, MonitorSmartphone, Swords } from 'lucide-react'
import type { ReactNode } from 'react'
import { Card } from '@/components/ui/Display'
import { Block, OperatorText } from './parts'

const CONTRACT = 'Nutzungsvertrag, Art. 6 Abs. 1 Buchst. b DSGVO'
const CONSENT = 'Deine Einwilligung, Art. 6 Abs. 1 Buchst. a DSGVO'
const INTEREST = 'Berechtigtes Interesse an einem sicheren Dienst, Art. 6 Abs. 1 Buchst. f DSGVO'

const KEPT: { icon: LucideIcon; title: string; what: string; why: string; basis: string; until: string }[] = [
  {
    icon: Mail,
    title: 'Dein Konto',
    what: 'Deine E-Mail-Adresse und dein Passwort. Das Passwort speichert nur der Anmeldedienst Supabase, und zwar als Hash. Skinwatch selbst speichert es nicht.',
    why: 'Damit du dich anmelden kannst und nur du an deine Listen kommst',
    basis: CONTRACT,
    until: 'Bis dein Konto gelöscht wird',
  },
  {
    icon: MonitorSmartphone,
    title: 'Deine Geräte',
    what: 'Name des Geräts, zum Beispiel „iPhone“, wann du dich dort angemeldet hast und wann es zuletzt aktiv war. Dazu ein Hash des Anmeldeschlüssels.',
    why: 'Damit du angemeldet bleibst und verlorene Geräte abmelden kannst',
    basis: CONTRACT,
    until: 'Bis du das Gerät abmeldest, sonst 90 Tage nach der letzten Nutzung',
  },
  {
    icon: List,
    title: 'Deine Inhalte',
    what: 'Listen, Wunschpreise, Loadouts, Trade-Ups, Käufe mit Preis und Datum, Einstellungen, dein Profil mit Name, Bild, Lieblingsskin und Abzeichen, der Verlauf deines Depots und deine Mitteilungen.',
    why: 'Damit Skinwatch rechnen und dich benachrichtigen kann, auf jedem Gerät mit demselben Stand',
    basis: CONTRACT,
    until: 'Bis du sie entfernst oder dein Konto gelöscht wird. Von Alarmen und Mitteilungen bleiben höchstens die neuesten 500.',
  },
  {
    icon: Boxes,
    title: 'Dein Steam-Profil',
    what: 'Nur wenn du es verbindest: SteamID, Name, Profilbild und dein CS2-Inventar mit den Einzelheiten der Skins. Dein Steam-Passwort bekommt Skinwatch nie.',
    why: 'Damit du siehst, was dein Inventar wert ist',
    basis: CONTRACT,
    until: 'Bis du Steam trennst oder dein Konto gelöscht wird',
  },
  {
    icon: Swords,
    title: 'Deine Matches',
    what: 'Nur wenn du eine Demo lädst: Werte, Positionen und Szenen des Matches, dazu Namen und Steam-IDs aller Spieler darin. Die Demo selbst bleibt auf deinem Gerät.',
    why: 'Damit du siehst, was du besser machen kannst',
    basis: CONTRACT,
    until: 'Bis du das Match löschst oder dein Konto gelöscht wird',
  },
  {
    icon: CloudDownload,
    title: 'Matches von selbst laden',
    what: 'Nur wenn du es einschaltest: dein Zugangscode für den Match-Verlauf von Steam, der letzte Match-Code und wann der Server zuletzt nachgesehen hat. Die Demo läuft nur durch den Arbeitsspeicher des Servers, gespeichert wird nur die Auswertung. Es bleiben höchstens die neuesten 60 Matches, die neuesten 15 davon in 3D.',
    why: 'Damit neue Matches von selbst ankommen, auch wenn dein Computer aus ist',
    basis: CONSENT,
    until: 'Bis du es ausschaltest, Steam trennst oder dein Konto gelöscht wird. Der Code ist dann sofort weg, die Matches bleiben, bis du sie löschst.',
  },
  {
    icon: Bell,
    title: 'Mitteilungen im Browser',
    what: 'Nur wenn du sie einschaltest: die Adresse, unter der dein Browser Mitteilungen annimmt, und zwei Schlüssel zum Verschlüsseln.',
    why: 'Damit Alarme auch ankommen, wenn Skinwatch zu ist',
    basis: CONSENT,
    until: 'Bis du sie ausschaltest oder das Gerät abmeldest',
  },
  {
    icon: Bot,
    title: 'Dein KI-Zugang',
    what: 'Nur wenn du einen erstellst: der Name der KI, wann du ihn erstellt hast und wann er zuletzt benutzt wurde. Dazu ein Hash des Schlüssels.',
    why: 'Damit deine KI deine Listen lesen und für dich Loadouts und Trade-Ups anlegen kann',
    basis: CONTRACT,
    until: 'Bis du die KI trennst, sonst 90 Tage nach der letzten Nutzung',
  },
  {
    icon: KeyRound,
    title: 'Dein Wiederherstellungscode',
    what: 'Nur wenn du einen erstellst: ein Hash des Codes mit deiner E-Mail-Adresse und dem Zeitpunkt.',
    why: 'Damit du ein vergessenes Passwort neu setzen kannst',
    basis: CONTRACT,
    until: 'Bis du ihn benutzt, einen neuen erstellst, mit einem neuen Passwort die anderen Geräte abmeldest oder dein Konto gelöscht wird',
  },
  {
    icon: Globe,
    title: 'Deine IP-Adresse',
    what: 'Ohne sie kann der Server dir keine Seite schicken. Beim Anmelden und beim Erstellen eines Kontos zählt er außerdem mit, wie viele Versuche von einer Adresse kommen. Skinwatch schreibt kein Zugriffsprotokoll.',
    why: 'Damit die Seite ankommt und niemand Passwörter durchprobiert oder massenhaft Konten anlegt',
    basis: INTEREST,
    until: 'Nur im Arbeitsspeicher, 15 Minuten nach einem Anmeldeversuch und 24 Stunden nach einem neuen Konto',
  },
]

const RECEIVERS: { name: string; text: string }[] = [
  {
    name: 'Steam (Valve Corporation, USA)',
    text: 'Bist du angemeldet, lädt dein Gerät die Bilder der Skins direkt von Steam. Dabei sieht Steam deine IP-Adresse. Verbindest du dein Profil, fragt der Server Steam nach deinem Namen, deinem Bild und deinem Inventar. Schaltest du das Laden von Matches ein, schickt er Steam außerdem deine SteamID und deinen Zugangscode und lädt die Demos dort herunter.',
  },
  {
    name: 'CSFloat',
    text: 'Öffnest du bei einem einzelnen Exemplar das Foto von CSFloat, lädt dein Gerät es direkt dort. Dabei sieht CSFloat deine IP-Adresse. Angebote und Verkäufe fragt der Server selbst ab, ohne Angaben zu dir.',
  },
  {
    name: 'GitHub (GitHub, Inc., USA)',
    text: 'Manche Bilder kommen von GitHub, und die Mac-App sucht dort nach neuen Versionen. GitHub sieht dabei deine IP-Adresse.',
  },
  {
    name: 'Mitteilungsdienst deines Browsers',
    text: 'Schaltest du Mitteilungen ein, laufen sie je nach Browser über Apple, Google, Mozilla oder Microsoft. Der Inhalt ist verschlüsselt, der Dienst kann ihn nicht lesen.',
  },
  {
    name: 'Der Anbieter deiner KI',
    text: 'Verbindest du eine KI, bekommt sie auf Nachfrage dein Inventar, deine Listen, deine Matches und deinen Steam-Namen. Was sie davon an ihren Anbieter schickt, regelt dessen Datenschutzerklärung. Skinwatch schickt von sich aus nichts dorthin.',
  },
]

const RIGHTS: { name: string; text: ReactNode }[] = [
  { name: 'Auskunft und Mitnehmen', text: 'Art. 15 und 20 DSGVO. In der App unter Einstellungen, Daten bekommst du alles aus deinem Konto als Datei.' },
  { name: 'Löschen', text: 'Art. 17 DSGVO. Dein Konto löschst du ebenfalls unter Einstellungen, Daten. Bietet die App das nicht an, schreib dem Betreiber.' },
  { name: 'Berichtigen', text: 'Art. 16 DSGVO. E-Mail, Profil und Listen kannst du selbst ändern.' },
  { name: 'Einschränken', text: 'Art. 18 DSGVO. Du kannst verlangen, dass deine Daten vorerst nur noch gespeichert und nicht weiter benutzt werden.' },
  { name: 'Einwilligung widerrufen', text: 'Art. 7 Abs. 3 DSGVO. Schalte die Mitteilungen oder das Laden von Matches einfach aus. Was vorher passiert ist, bleibt rechtmäßig.' },
  { name: 'Beschwerde', text: 'Art. 77 DSGVO. Du kannst dich bei einer Datenschutzbehörde beschweren, zum Beispiel in dem Bundesland, in dem du wohnst.' },
]

export const Privacy = () => (
  <>
    <p className="text-soft mt-4 text-base leading-7 text-pretty md:text-lg">
      Kurz gesagt: Skinwatch speichert nur, was es zum Rechnen braucht. Es gibt keine Werbung und kein Tracking. Deine Daten kannst du jederzeit
      mitnehmen oder löschen.
    </p>
    <Block title="Wer verantwortlich ist">
      <OperatorText part="operator" />
    </Block>
    <Block title="Was gespeichert wird">
      <ul className="space-y-3">
        {KEPT.map(({ icon: Icon, title, what, why, basis, until }) => (
          <li key={title}>
            <Card className="p-5 md:p-6">
              <h3 className="text-ink flex items-center gap-3 text-base font-semibold">
                <span className="bg-raised flex size-9 shrink-0 items-center justify-center rounded-xl">
                  <Icon className="size-4.5" aria-hidden />
                </span>
                {title}
              </h3>
              <p className="mt-3">{what}</p>
              <dl className="border-line mt-4 grid gap-x-6 gap-y-3 border-t pt-4 text-[13px] leading-5 md:grid-cols-3">
                <Detail label="Wofür">{why}</Detail>
                <Detail label="Grundlage">{basis}</Detail>
                <Detail label="Wie lange">{until}</Detail>
              </dl>
            </Card>
          </li>
        ))}
      </ul>
      <p>
        E-Mail-Adresse und Passwort brauchst du für ein Konto. Alles andere gibst du freiwillig an, ohne diese Angaben fehlt nur die jeweilige Funktion.
        Eine automatische Entscheidung über dich im Sinne von Art. 22 DSGVO trifft Skinwatch nicht.
      </p>
      <p>
        Löschst du dein Konto, wird alles davon auf dem Server gelöscht. Der Server sichert jeden Tag nur die Daten des Betreibers und überschreibt diese
        Kopien nach 7 Tagen. Sichert der Betreiber zusätzlich die Datenbank, verschwinden deine Daten dort erst, wenn auch diese Sicherung überschrieben wird.
      </p>
    </Block>
    <Block title="Cookie und Speicher im Browser">
      <p>
        Skinwatch setzt ein einziges Cookie, und zwar erst beim Anmelden: <code className="text-ink font-mono text-[13px]">skinwatch_session</code> hält dich
        angemeldet, höchstens 90 Tage nach der letzten Nutzung.
      </p>
      <p>
        Ab dem ersten Anmelden liegen im lokalen Speicher deines Browsers die Dateien der App und der letzte Stand deiner Daten, zum Beispiel Listen,
        Inventar, Profil und zuletzt gesuchte Skins. So startet Skinwatch schnell und auch ohne Netz.
      </p>
      <p>
        Beim Abmelden wird dieser Stand gelöscht. Es bleiben nur die Dateien der App, deine Einstellung für hell oder dunkel und die Nummer der Version,
        deren Neuigkeiten du zuletzt gelesen hast.
      </p>
      <p>Das alles ist nötig, damit die App so funktioniert, wie du es möchtest. Eine Einwilligung braucht es dafür nicht (§ 25 Abs. 2 Nr. 2 TDDDG).</p>
    </Block>
    <Block title="Wer Daten bekommt">
      <h3 className="text-ink font-semibold">Hosting</h3>
      <p>Hier stehen der Server, die Datenbank und der Anmeldedienst. Eine Hosting-Firma verarbeitet die Daten nur im Auftrag des Betreibers.</p>
      <OperatorText part="hosting" />
      {RECEIVERS.map(({ name, text }) => (
        <div key={name} className="pt-2">
          <h3 className="text-ink font-semibold">{name}</h3>
          <p className="mt-1">{text}</p>
        </div>
      ))}
      <p className="pt-2">
        Diese Firmen sitzen in den USA oder verarbeiten Daten dort. Für Firmen, die nach dem EU-US Data Privacy Framework zertifiziert sind, gilt ein
        Angemessenheitsbeschluss der EU (Art. 45 DSGVO). Sonst ist die Übermittlung nötig, damit die Funktion arbeitet, die du benutzt (Art. 49 Abs. 1
        Buchst. b DSGVO), bei Mitteilungen und beim Laden von Matches beruht sie auf deiner Einwilligung (Art. 49 Abs. 1 Buchst. a DSGVO).
      </p>
      <p>Öffnest du einen Marktplatz aus Skinwatch heraus, gilt dort die Datenschutzerklärung dieser Seite.</p>
    </Block>
    <Block title="Deine Rechte">
      <Card className="border-accent! text-ink p-5 md:p-6">
        <h3 className="font-semibold">Du kannst widersprechen</h3>
        <p className="mt-1">
          Wo sich Skinwatch auf ein berechtigtes Interesse stützt, kannst du der Verarbeitung jederzeit widersprechen, wenn deine besondere Situation dafür
          spricht (Art. 21 DSGVO). Schreib dazu dem Betreiber.
        </p>
      </Card>
      <dl className="divide-line divide-y">
        {RIGHTS.map(({ name, text }) => (
          <div key={name} className="grid gap-1 py-4 md:grid-cols-[13rem_1fr] md:gap-6">
            <dt className="text-ink font-medium">{name}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </Block>
    <p className="text-dim mt-12 text-[13px]">Stand: Dezember 2026</p>
  </>
)

const Detail = ({ label, children }: { label: string; children: ReactNode }) => (
  <div>
    <dt className="label-mono">{label}</dt>
    <dd className="mt-1">{children}</dd>
  </div>
)
