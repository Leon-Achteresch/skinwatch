import { useEffect } from 'react'
import { Logo } from '@/features/landing/Logo'
import type { LegalPage as Page } from '@/lib/api'
import { cx } from '@/lib/cx'
import { Block, OperatorText } from './parts'
import { Privacy } from './Privacy'

const PAGES: { page: Page; title: string; label: string }[] = [
  { page: 'impressum', title: 'Impressum', label: 'Impressum' },
  { page: 'datenschutz', title: 'Datenschutzerklärung', label: 'Datenschutz' },
]

export default function LegalPage({ page }: { page: Page }) {
  const { title } = PAGES.find((known) => known.page === page)!
  useEffect(() => {
    document.title = `${title} · Skinwatch`
  }, [title])
  return (
    <div className="mx-auto max-w-3xl overflow-x-clip px-5 pt-[env(safe-area-inset-top)] pb-[max(4rem,env(safe-area-inset-bottom))] text-[15px] leading-6 select-text [&_a]:cursor-pointer">
      <header className="flex h-20 items-center gap-4">
        <a href="/" aria-label="Zur Startseite von Skinwatch" className="flex items-center gap-2.5 text-lg font-semibold tracking-tight touch:h-11">
          <Logo className="h-7" />
          <span className="max-[400px]:hidden">Skinwatch</span>
        </a>
        <nav aria-label="Rechtliches" className="bg-raised ml-auto flex rounded-full p-1 text-sm font-medium">
          {PAGES.map(({ page: other, label }) => (
            <a
              key={other}
              href={`/${other}`}
              aria-current={other === page ? 'page' : undefined}
              className={cx('flex h-8 items-center rounded-full px-4 touch:h-10', other === page ? 'bg-canvas text-ink' : 'text-soft hover:text-ink')}
            >
              {label}
            </a>
          ))}
        </nav>
      </header>
      <main className="pt-10 md:pt-16">
        <h1 className="text-[clamp(1.75rem,7.6vw,3.5rem)] leading-tight font-semibold tracking-[-0.04em]">{title}</h1>
        {page === 'impressum' ? <Imprint /> : <Privacy />}
      </main>
    </div>
  )
}

const Imprint = () => (
  <>
    <Block title="Betreiber dieser Seite">
      <OperatorText part="operator" />
    </Block>
    <Block title="Marken und Bilder">
      <p>
        Skinwatch gehört nicht zu Valve oder Steam und wird von ihnen weder geprüft noch unterstützt. Counter-Strike, Steam und die Bilder der Skins
        gehören der Valve Corporation. Namen und Logos der Marktplätze gehören ihren Betreibern.
      </p>
    </Block>
  </>
)
