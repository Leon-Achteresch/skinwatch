import { lazy, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { type LoginMode, LoginScreen } from '@/features/login/LoginScreen'
import { openLayer } from '@/lib/navigation'

export const loadLanding = () => import('./Landing')
const Landing = lazy(loadLanding)

export function Entrance({ landing, prepare }: { landing: boolean; prepare: () => Promise<unknown> }) {
  const [form, setForm] = useState<LoginMode | null>(landing ? null : 'connection_login')
  const left = useRef<{ scroll: number; focus: Element | null }>(null)
  const isOpen = form !== null
  const close = () => setForm(null)

  useEffect(() => {
    if (landing) history.scrollRestoration = 'manual'
  }, [landing])
  useEffect(() => {
    if (!isOpen) return
    void prepare().catch(() => undefined)
    if (landing) return openLayer(close)
  }, [isOpen, landing, prepare])
  useLayoutEffect(() => {
    if (isOpen || !left.current) return
    const { scroll, focus } = left.current
    window.scrollTo(0, scroll)
    if (focus instanceof HTMLElement) focus.focus({ preventScroll: true })
  }, [isOpen])

  return (
    <>
      {landing && (
        <div hidden={isOpen}>
          <Landing
            open={(mode) => {
              left.current = { scroll: window.scrollY, focus: document.activeElement }
              setForm(mode)
            }}
          />
        </div>
      )}
      {form && <LoginScreen start={form} onBack={landing ? close : undefined} />}
    </>
  )
}
