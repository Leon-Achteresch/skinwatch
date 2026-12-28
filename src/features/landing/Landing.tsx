import { useEffect } from 'react'
import { Button } from '@/components/ui/Button'
import { PageLink } from '@/features/legal/PageLink'
import type { LoginMode } from '@/features/login/LoginScreen'
import { LogoParade } from '@/features/login/LogoParade'
import { cx } from '@/lib/cx'
import { MARKET_LOGOS } from '@/lib/logos'
import { Devices } from './Devices'
import { Features } from './Features'
import { Hero } from './Hero'
import { Logo } from './Logo'
import { GITHUB, Halves, jump, Settle, WIDTH } from './parts'
import { Questions } from './Questions'
import { Safety } from './Safety'
import { ASIIMOV, BLAZE, GLOVES, KARAMBIT, PRINTSTREAM } from './skins'
import { Steps } from './Steps'

const PLACES = [
  { id: 'funktionen', label: 'Funktionen' },
  { id: 'geraete', label: 'Mac und Handy' },
  { id: 'sicherheit', label: 'Sicherheit' },
  { id: 'fragen', label: 'Fragen' },
]

export default function Landing({ open }: { open: (mode: LoginMode) => void }) {
  const start = () => open('connection_register')
  useEffect(() => {
    const { title } = document
    document.title = 'Skinwatch · CS2-Skins günstiger tauschen'
    return () => void (document.title = title)
  }, [])
  return (
    <div className="overflow-x-clip text-[15px] leading-6 select-text [&_a]:cursor-pointer [&_button]:cursor-pointer">
      <header className="bg-canvas/95 sticky top-0 z-40 pt-[env(safe-area-inset-top)] backdrop-blur-xl">
        <div className={cx(WIDTH, 'flex h-16 items-center gap-1.5')}>
          <span className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
            <Logo className="h-7" />
            <span className="max-[400px]:sr-only">Skinwatch</span>
          </span>
          <nav aria-label="Auf dieser Seite" className="text-soft ml-8 flex gap-1 text-sm font-medium max-lg:hidden">
            {PLACES.map(({ id, label }) => (
              <a key={id} href={`#${id}`} onClick={jump} className="hover:bg-raised hover:text-ink flex h-9 items-center rounded-full px-3.5">
                {label}
              </a>
            ))}
          </nav>
          <Button variant="ghost" onClick={() => open('connection_login')} className="ml-auto h-9 text-sm">
            Anmelden
          </Button>
          <Button variant="primary" onClick={start} className="h-9 text-sm">
            Kostenlos starten
          </Button>
        </div>
      </header>
      <main>
        <Hero onStart={start} />
        <section aria-label="Marktplätze" className={cx(WIDTH, 'pt-24 text-center md:pt-28')}>
          <p className="text-soft text-balance">
            <strong className="text-ink font-semibold">{MARKET_LOGOS.length} Marktplätze</strong> an einem Ort, über 20 davon mit Preisen
          </p>
          <LogoParade className="mt-6" />
        </section>
        <Features />
        <Steps />
        <Devices />
        <Safety />
        <Questions />
        <Closing onStart={start} />
      </main>
      <Footer />
    </div>
  )
}

const FAN = [
  { skin: PRINTSTREAM, className: '-rotate-12 translate-y-5 md:translate-y-8' },
  { skin: BLAZE, className: '-rotate-6 translate-y-1 md:translate-y-2' },
  { skin: KARAMBIT, className: 'z-10' },
  { skin: GLOVES, className: 'rotate-6 translate-y-1 md:translate-y-2' },
  { skin: ASIIMOV, className: 'rotate-12 translate-y-5 md:translate-y-8' },
]

const Closing = ({ onStart }: { onStart: () => void }) => (
  <section aria-labelledby="schluss-title" className={cx(WIDTH, 'pt-24 md:pt-36')}>
    <div className="relative isolate overflow-clip rounded-[28px] bg-black px-6 pt-16 text-center text-white ring-1 ring-white/10 md:rounded-[40px] md:pt-24">
      <Halves className="-z-10" />
      <span aria-hidden className="absolute inset-0 -z-10 [background:radial-gradient(46%_54%_at_50%_34%,rgb(0_0_0/0.88)_30%,transparent)]" />
      <h2 id="schluss-title" className="mx-auto max-w-2xl text-[clamp(2rem,6vw,4rem)] leading-[1.02] font-semibold tracking-[-0.04em] text-balance">
        Was ist dein Inventar wirklich wert?
      </h2>
      <p className="mx-auto mt-4 max-w-md text-base leading-7 text-white/70 md:text-lg">Finde es raus. Ein Konto kostet nichts und ist in einer Minute angelegt.</p>
      <Button onClick={onStart} className="bg-white! text-black! hover:bg-white/85! mt-8 h-12 px-6 text-[15px] touch:h-12">
        Kostenlos starten
      </Button>
      <Settle className="-mb-3 mt-12 flex justify-center md:-mb-6 md:mt-20">
        {FAN.map(({ skin, className }) => (
          <span
            key={skin.name}
            style={{ color: skin.rarityColor }}
            className={cx('relative -mx-2.5 aspect-[4/5] w-[27%] max-w-44 shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-neutral-900 md:-mx-3 md:rounded-3xl', className)}
          >
            <span className="absolute inset-0 opacity-45 [background:radial-gradient(90%_70%_at_50%_100%,currentColor,transparent)]" />
            <img src={skin.imageUrl} alt="" width={512} height={384} loading="lazy" draggable={false} className="relative size-full object-contain p-2 md:p-4" />
            <span className="absolute inset-x-0 bottom-0 h-1 bg-current" />
          </span>
        ))}
      </Settle>
    </div>
  </section>
)

const FOOT_LINK = 'hover:text-ink flex items-center touch:h-11'

const Footer = () => (
  <footer className={cx(WIDTH, 'mt-24 pb-[max(2.5rem,env(safe-area-inset-bottom))] md:mt-32')}>
    <div className="border-line flex flex-wrap items-center gap-x-8 gap-y-4 border-t pt-8">
      <span className="flex items-center gap-2.5 text-base font-semibold tracking-tight">
        <Logo className="h-6" />
        Skinwatch
      </span>
      <nav aria-label="Rechtliches und Links" className="text-soft flex flex-wrap gap-x-6 gap-y-1 text-sm md:ml-auto">
        <PageLink page="impressum" className={FOOT_LINK}>
          Impressum
        </PageLink>
        <PageLink page="datenschutz" className={FOOT_LINK}>
          Datenschutz
        </PageLink>
        <a href={GITHUB} target="_blank" rel="noopener" className={FOOT_LINK}>
          GitHub
        </a>
      </nav>
    </div>
    <p className="text-dim mt-6 max-w-3xl text-[13px] leading-5 text-pretty">
      Skinwatch gehört nicht zu Valve oder Steam und wird von ihnen weder geprüft noch unterstützt. Counter-Strike, Steam und die Bilder der Skins gehören
      der Valve Corporation. Namen und Logos der Marktplätze gehören ihren Betreibern.
    </p>
  </footer>
)
