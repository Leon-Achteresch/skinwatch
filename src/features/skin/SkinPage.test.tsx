import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Offer } from '@/bindings/Offer'
import type { WatchEntry } from '@/bindings/WatchEntry'
import { ToastProvider } from '@/components/ui/Overlay'
import { readRecent } from '@/features/search/recent'
import { type Backend, type Commands, setBackend } from '@/lib/api'
import { createMockBackend } from '@/lib/mock'
import { createQueryClient } from '@/lib/queries'
import { SkinPage } from './SkinPage'

const REDLINE = 'AK-47 | Redline (Field-Tested)'
const KARAMBIT = '★ Karambit | Doppler Phase 2 (Factory New)'
const ASIIMOV = 'AWP | Asiimov (Field-Tested)'
const CASE = 'Kilowatt Case'
const plainItem = { name: CASE, imageUrl: null, category: null, rarityColor: null }

const offer = (marketId: string, totalCents: number, more: Partial<Offer> = {}): Offer => ({
  marketId,
  marketName: marketId,
  priceCents: totalCents,
  askCents: null,
  totalCents,
  feeCents: 0,
  count: 5,
  instant: false,
  url: `https://${marketId}.example`,
  fetchedAt: Date.now(),
  warnings: [],
  ...more,
})

type Overrides = { [K in keyof Commands]?: (args: Commands[K]['args']) => Commands[K]['result'] }

function show(name: string, overrides: Overrides = {}, onClose = () => undefined) {
  const mock = createMockBackend()
  const calls = vi.fn()
  const backend: Backend = {
    on: mock.on,
    call: async (command, ...args) => {
      calls(command, args[0])
      const override = overrides[command]
      return override ? override(args[0] as never) : mock.call(command, ...args)
    },
  }
  setBackend(backend)
  render(
    <QueryClientProvider client={createQueryClient()}>
      <ToastProvider>
        <SkinPage name={name} onClose={onClose} />
      </ToastProvider>
    </QueryClientProvider>,
  )
  return calls
}

async function findViewer() {
  const frame = await screen.findByTitle<HTMLIFrameElement>('Redline in 3D, drehen mit A und D')
  const viewer = frame.contentWindow!
  const sent = vi.spyOn(viewer, 'postMessage').mockImplementation(() => undefined)
  act(() => void window.dispatchEvent(new MessageEvent('message', { source: viewer, data: { type: 'cs3d:ready' } })))
  return { frame, lastLoad: () => sent.mock.calls.at(-1)?.[0] as { name: string; options: Record<string, string> } }
}

const patternOf = (label: RegExp) => screen.getByText(label).textContent!.match(/\d+$/)![0]
const withViewer = { viewer_link: () => ({ url: 'http://localhost:3000/3d/token/index.html' }) }

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function showModal() {
    this.open = true
  }
})

describe('SkinPage', () => {
  it('recommends nothing when no offer can be trusted', async () => {
    const risky = [offer('Steam', 169_016, { warnings: ['noPayoutToGermany', 'anyPhase'] }), offer('DMarket', 154_156, { warnings: ['anyPhase'] })]
    show(KARAMBIT, { compare_item: () => ({ item: { ...plainItem, name: KARAMBIT }, sell: risky, sellNow: risky, buy: risky, links: [], bestSell: null, bestBuy: null }) })
    expect(await screen.findByText('Gerade kein verlässliches Angebot')).toBeInTheDocument()
    expect(screen.queryByText('Hier bekommst du am meisten')).not.toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Angebote mit Vorsicht' })).getAllByRole('listitem')).toHaveLength(2)
    expect(screen.queryByText(/zum besten Angebot/)).not.toBeInTheDocument()
  })

  it('does not offer to sell what no market takes', async () => {
    show('5 Year Veteran Coin')
    expect(await screen.findByText('Nicht verkaufbar')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Ich verkaufe das' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Erneut versuchen' })).not.toBeInTheDocument()
  })

  it('opens the page of the best offer and switches the side', async () => {
    const calls = show(REDLINE)
    await userEvent.click(await screen.findByRole('button', { name: /Hier bekommst du am meisten.*Market\.CSGO/ }))
    expect(calls).toHaveBeenCalledWith('open_item', { name: REDLINE })
    expect(calls).toHaveBeenCalledWith('open_url', { url: 'https://marketcsgo.example/item' })
    await userEvent.click(screen.getByRole('radio', { name: /^Kaufen/ }))
    expect(screen.getByRole('button', { name: /Hier zahlst du am wenigsten.*BUFF163/ })).toBeVisible()
  })

  it('shows warnings in plain words', async () => {
    show(REDLINE)
    await userEvent.click(await screen.findByRole('button', { name: /^Mit Vorsicht/ }))
    const risky = screen.getByRole('list', { name: 'Angebote mit Vorsicht' })
    expect(within(risky).getAllByText('Keine Auszahlung nach Deutschland')).toHaveLength(2)
    expect(within(risky).getByText('Preis veraltet')).toBeVisible()
  })

  it('switches to buy orders that pay at once', async () => {
    show(REDLINE)
    await userEvent.click(await screen.findByRole('radio', { name: 'Sofort verkaufen' }))
    expect(await screen.findByRole('button', { name: /Hier bekommst du sofort am meisten.*Market\.CSGO.*Kaufangebote/ })).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: /^Kaufen/ }))
    expect(screen.queryByRole('radio', { name: 'Sofort verkaufen' })).toBeNull()
  })

  it('says when no buy orders are known and leads back', async () => {
    show(CASE, { compare_item: () => ({ item: plainItem, sell: [offer('a', 10)], sellNow: [], buy: [], links: [], bestSell: null, bestBuy: null }) })
    await userEvent.click(await screen.findByRole('radio', { name: /^Verkaufen/ }))
    await userEvent.click(await screen.findByRole('radio', { name: 'Sofort verkaufen' }))
    expect(await screen.findByText('Keine Kaufangebote bekannt')).toBeVisible()
    await userEvent.click(screen.getByRole('button', { name: 'Preise mit Warten zeigen' }))
    expect(screen.getByRole('button', { name: /Hier bekommst du am meisten/ })).toBeVisible()
  })

  it('shows the lowest ask next to the realistic price only when they really differ', async () => {
    const sell = [offer('far', 2100, { priceCents: 2310, askCents: 2547 }), offer('near', 2000, { priceCents: 2310, askCents: 2311 })]
    show(CASE, { compare_item: () => ({ item: plainItem, sell, sellNow: [], buy: [], links: [], bestSell: null, bestBuy: null }) })
    await userEvent.click(await screen.findByRole('radio', { name: /^Verkaufen/ }))
    expect(await screen.findByRole('button', { name: /far.*Günstigstes Angebot 25,47\s€, realistisch 23,10\s€/ })).toBeVisible()
    expect(screen.getByRole('button', { name: /near.*Verkaufspreis 23,10\s€/ })).not.toHaveTextContent('realistisch')
  })

  it('adds an item, then offers removal and undo with the old target', async () => {
    const calls = show(REDLINE)
    await screen.findByText('Du verkaufst das')
    await userEvent.click(screen.getByRole('radio', { name: /^Kaufen/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Ich will das kaufen' }))
    expect(calls).toHaveBeenCalledWith('add_entry', { entry: { side: 'buy', name: REDLINE, quantity: 1, targetCents: null } })
    await userEvent.click(await screen.findByRole('button', { name: 'Nicht mehr kaufen' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Rückgängig' }))
    expect(await screen.findByText('Du willst das kaufen')).toBeVisible()
  })

  it('says that an unknown supply and median are unknown', async () => {
    show(CASE, {
      compare_item: () => ({ item: plainItem, sell: [offer('a', 10, { count: null })], sellNow: [], buy: [], links: [], bestSell: null, bestBuy: null }),
      item_history: () => ({ points: [], sales: [{ days: 7, medianCents: null, minCents: null, maxCents: null, volume: 0 }] }),
    })
    await userEvent.click(await screen.findByRole('radio', { name: /^Verkaufen/ }))
    expect(await screen.findByText(/Anzahl unbekannt/)).toBeVisible()
    expect(screen.getByText('Nur eine Seite hat gerade einen verlässlichen Preis')).toBeVisible()
    expect(await screen.findByText('Verlauf wird ab heute aufgezeichnet')).toBeVisible()
    expect(screen.getByText('Keine Verkäufe')).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: /^Kaufen/ }))
    expect(screen.getByText('Kein Kaufpreis bekannt')).toBeVisible()
  })

  it('offers to load missing prices again only to the operator', async () => {
    const state = await createMockBackend().call('get_state')
    for (const isOwner of [true, false]) {
      show(CASE, {
        get_state: () => ({ ...state, isOwner }),
        compare_item: () => ({ item: plainItem, sell: [offer('a', 10)], sellNow: [], buy: [], links: [], bestSell: null, bestBuy: null }),
      })
      await userEvent.click(await screen.findByRole('radio', { name: /^Kaufen/ }))
      expect(await screen.findByText('Kein Kaufpreis bekannt')).toBeVisible()
      expect(screen.queryAllByRole('button', { name: 'Preise neu laden' })).toHaveLength(isOwner ? 1 : 0)
      cleanup()
    }
  })

  it('reads the history day by day with the keyboard', async () => {
    show(REDLINE)
    const slider = await screen.findByRole('slider', { name: 'Tag im Preisverlauf' })
    const latest = slider.getAttribute('aria-valuetext')
    slider.focus()
    await userEvent.keyboard('{ArrowLeft}')
    expect(slider.getAttribute('aria-valuetext')).not.toBe(latest)
    expect(slider.getAttribute('aria-valuetext')).toMatch(/CSFloat .*€, Skinport .*€/)
    await userEvent.keyboard('{End}')
    expect(slider).toHaveAttribute('aria-valuetext', latest)
  })

  it('offers a retry when the comparison fails', async () => {
    let failing = true
    const mock = createMockBackend()
    const good = await mock.call('compare_item', { name: REDLINE, quantity: 1 })
    show(REDLINE, {
      compare_item: () => {
        if (failing) throw { code: 'x', message: 'Zeitüberschreitung' }
        return good
      },
    })
    expect(await screen.findByText('Zeitüberschreitung')).toBeVisible()
    failing = false
    await userEvent.click(screen.getByRole('button', { name: 'Erneut versuchen' }))
    expect(await screen.findByRole('button', { name: /Hier bekommst du am meisten/ })).toBeVisible()
  })

  it('shows a failed page opening on the page', async () => {
    show(REDLINE, {
      open_url: () => {
        throw { code: 'x', message: 'Browser nicht gefunden' }
      },
    })
    await userEvent.click(await screen.findByRole('button', { name: /Hier bekommst du am meisten/ }))
    expect(await screen.findByText('Browser nicht gefunden')).toBeVisible()
  })

  it('shows what the skin costs and brings, from the lowest to the highest page', async () => {
    show(REDLINE)
    expect(await screen.findByRole('radio', { name: /^Kaufen.*von\s*21,42\s€\s*bis\s*25,70\s€.*BUFF163/ })).toBeVisible()
    expect(screen.getByRole('radio', { name: /^Verkaufen.*von\s*20,83\s€\s*bis\s*23,19\s€.*Market\.CSGO/ })).toBeVisible()
  })

  it('loads picture and prices of the chosen wear and edition', async () => {
    const calls = show(REDLINE)
    await userEvent.click(await screen.findByRole('radio', { name: /^Minimal Wear, ab/ }))
    await waitFor(() => expect(calls).toHaveBeenCalledWith('compare_item', { name: 'AK-47 | Redline (Minimal Wear)', quantity: 1 }))
    expect(screen.getByRole('radio', { name: /^Factory New/ })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: /^Zustand und Muster/ }))
    const facts = screen.getByRole('dialog', { name: 'Zustand und Muster' })
    expect(within(facts).getByText(/^Minimal Wear: Float 0,10 bis 0,15$/)).toBeVisible()
    await userEvent.click(within(facts).getByRole('button', { name: 'Schließen' }))
    await userEvent.click(screen.getByRole('radio', { name: 'StatTrak™' }))
    await waitFor(() => expect(calls).toHaveBeenCalledWith('open_item', { name: expect.stringMatching(/^StatTrak™ AK-47 \| Redline/) }))
  })

  it('changes the phase and says that it decides the price', async () => {
    const calls = show(KARAMBIT)
    await userEvent.click(await screen.findByRole('radio', { name: 'Phase 4' }))
    await waitFor(() => expect(calls).toHaveBeenCalledWith('compare_item', { name: '★ Karambit | Doppler Phase 4 (Factory New)', quantity: 1 }))
    expect(screen.getByRole('heading', { name: 'Doppler' })).toBeVisible()
    expect(screen.getByRole('button', { name: /^Zustand und Muster.*Muster zählt für den Preis/ })).toBeVisible()
  })

  it('falls back to the picture without 3D, zooms and walks through the wears', async () => {
    show(REDLINE)
    await userEvent.click(await screen.findByRole('button', { name: 'In 3D drehen' }))
    const viewer = await screen.findByRole('dialog', { name: `Bild von ${REDLINE}` })
    const field = await within(viewer).findByRole('radio', { name: 'Field-Tested' })
    expect(within(viewer).getByText(/3D-Ansicht ist gerade nicht erreichbar/)).toBeVisible()
    expect(field).toBeChecked()
    field.focus()
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(screen.getByRole('radio', { name: 'Well-Worn' })).toBeChecked())
    within(viewer).getByRole('button', { name: 'Bild heranholen' }).focus()
    await userEvent.keyboard(' ')
    await userEvent.click(within(viewer).getByRole('button', { name: 'Bild verkleinern' }))
    expect(within(viewer).getByRole('button', { name: 'Bild heranholen' })).toBeVisible()
  })

  it('turns the own copy in 3D with its real float and pattern until another one is chosen', async () => {
    const calls = show(REDLINE, withViewer)
    await screen.findAllByRole('button', { name: /^Ansehen:\s?Float/ })
    const pattern = patternOf(/^Field-Tested · Muster \d+$/)
    await userEvent.click(screen.getByRole('button', { name: 'In 3D drehen' }))
    const { lastLoad } = await findViewer()
    const viewer = within(screen.getByRole('dialog'))
    expect(lastLoad()).toMatchObject({ name: REDLINE, options: { seed: pattern } })
    expect(viewer.getByText('Dein Exemplar')).toBeVisible()
    fireEvent.change(viewer.getByRole('slider', { name: 'Abnutzung' }), { target: { value: '0.12' } })
    await waitFor(() => expect(lastLoad()).toMatchObject({ name: 'AK-47 | Redline (Minimal Wear)', options: { float: '0.12', seed: pattern } }))
    await waitFor(() => expect(viewer.queryByText('Dein Exemplar')).toBeNull())
    await waitFor(() => expect(calls).toHaveBeenCalledWith('compare_item', { name: 'AK-47 | Redline (Minimal Wear)', quantity: 1 }))
  })

  it('opens exactly the chosen copy', async () => {
    show(REDLINE)
    const copies = await screen.findAllByRole('button', { name: /^Ansehen:\s?Float 0,\d{4}/ })
    expect(copies).toHaveLength(2)
    const float = copies[1]!.textContent!.match(/0,\d{4}/)![0]
    await userEvent.click(copies[1]!)
    const dialog = await screen.findByRole('dialog', { name: `Dein StatTrak™ ${REDLINE}` })
    expect(within(dialog).getByRole('group', { name: 'Float' })).toHaveTextContent(float)
    await userEvent.click(within(dialog).getByRole('button', { name: 'Vorheriger Skin' }))
    expect(await screen.findByRole('dialog', { name: `Dein ${REDLINE}` })).toBeVisible()
  })

  it('changes the wear with the arrow keys in the 3D view, but not on the slider', async () => {
    show(REDLINE, withViewer)
    await userEvent.click(await screen.findByRole('button', { name: 'In 3D drehen' }))
    const { frame, lastLoad } = await findViewer()
    fireEvent.keyDown(screen.getByRole('slider', { name: 'Abnutzung' }), { key: 'ArrowRight' })
    expect(lastLoad().name).toBe(REDLINE)
    fireEvent.keyDown(frame, { key: 'ArrowRight' })
    await waitFor(() => expect(lastLoad().name).toBe('AK-47 | Redline (Well-Worn)'))
  })

  it('names the buy order that pays more than waiting and shows that list first', async () => {
    const compare = { item: { ...plainItem, name: CASE }, sell: [offer('waits', 100)], sellNow: [offer('pays', 150, { instant: true })], buy: [], links: [], bestSell: null, bestBuy: null }
    show(CASE, { compare_item: () => compare })
    const sell = await screen.findByRole('radio', { name: /^Verkaufen.*Am meisten auf pays/ })
    expect(sell).toHaveTextContent(/1,00.*1,50/)
    await userEvent.click(sell)
    expect(await screen.findByRole('radio', { name: 'Sofort verkaufen' })).toBeChecked()
    expect(screen.getByRole('button', { name: /Hier bekommst du sofort am meisten.*pays/ })).toBeVisible()
    await userEvent.click(screen.getByRole('radio', { name: 'Warten' }))
    expect(screen.getByRole('button', { name: /Hier bekommst du am meisten.*waits/ })).toBeVisible()
  })

  it('names the price situation of the chosen side', async () => {
    show(REDLINE)
    const signal = await screen.findByRole('region', { name: 'Preislage' })
    expect(signal).toHaveTextContent('Preis ist gerade hoch. Guter Zeitpunkt zum Einstellen.')
    await userEvent.click(screen.getByRole('radio', { name: /^Kaufen/ }))
    await waitFor(() => expect(signal).toHaveTextContent('Gerade teuer. Ohne Eile lieber warten.'))
  })

  const take = async () => {
    const tips = await screen.findByRole('region', { name: 'So zahlst du weniger' })
    await userEvent.click((await within(tips).findAllByRole('button', { name: 'Übernehmen' }))[0]!)
  }

  it('replaces the wished skin with the better one', async () => {
    const calls = show(REDLINE)
    await userEvent.click(await screen.findByRole('radio', { name: /^Kaufen/ }))
    await userEvent.click(await screen.findByRole('button', { name: 'Ich will das kaufen' }))
    await take()
    expect(await screen.findByText('Auf deiner Liste ausgetauscht.')).toBeVisible()
    const [wished, taken] = calls.mock.calls.filter(([command]) => command === 'add_entry').map(([, args]) => args.entry)
    expect(wished).toMatchObject({ side: 'buy', name: REDLINE })
    expect(taken).toMatchObject({ side: 'buy', targetCents: null })
    expect(taken.name).not.toBe(REDLINE)
    expect(screen.getByRole('region', { name: `Skin ${taken.name}` })).toBeVisible()
    expect(calls.mock.calls.filter(([command]) => command === 'remove_entry')).toHaveLength(1)
  })

  it('keeps the wished skin when the better one could not be added', async () => {
    const listed: WatchEntry = { id: 77, side: 'buy', item: { ...plainItem, name: REDLINE }, quantity: 1, targetCents: null, alertEnabled: true, inPlan: true, createdAt: 0 }
    const calls = show(REDLINE, { list_entries: () => [listed], add_entry: () => Promise.reject({ code: 'io', message: 'Kaputt' }) as never })
    await take()
    expect(await screen.findByText('Kaputt')).toBeVisible()
    expect(calls.mock.calls.filter(([command]) => command === 'remove_entry')).toHaveLength(0)
  })

  it('explains the own bid and copies its price', async () => {
    const user = userEvent.setup()
    show(ASIIMOV)
    await user.click(await screen.findByRole('radio', { name: /^Kaufen/ }))
    await user.click(await screen.findByRole('button', { name: /^Biete .* statt sofort zu kaufen/ }))
    await user.click(await screen.findByRole('button', { name: 'Preis kopieren' }))
    expect(await screen.findByRole('button', { name: 'Kopiert' })).toBeVisible()
    expect(await navigator.clipboard.readText()).toMatch(/^\d+\.\d\d$/)
  })

  it('calculates how to build the skin', async () => {
    show(ASIIMOV)
    await userEvent.click(await screen.findByRole('radio', { name: /^Kaufen/ }))
    await userEvent.click(await screen.findByRole('button', { name: /^Selbst bauen statt kaufen/ }))
    const dialog = await screen.findByRole('dialog', { name: 'Trade-Up-Rechner' })
    expect(await within(dialog).findByText(/Durchschnitt, kein Versprechen/)).toBeVisible()
  })

  it('copies a link that opens this very skin', async () => {
    const user = userEvent.setup()
    show(REDLINE)
    await user.click(await screen.findByRole('button', { name: 'Teilen' }))
    expect(await screen.findByText('Link kopiert')).toBeInTheDocument()
    const link = new URL(await navigator.clipboard.readText())
    expect(link.searchParams.get('item')).toBe(REDLINE)
  })

  it('remembers the skin for the start page and the search', async () => {
    localStorage.clear()
    show(REDLINE)
    await waitFor(() => expect(readRecent().map(({ name }) => name)).toEqual([REDLINE]))
    localStorage.clear()
  })

  it('gives the focus back when it closes, but only when nothing else took it', async () => {
    const opener = document.body.appendChild(document.createElement('button'))
    const other = document.body.appendChild(document.createElement('button'))
    opener.focus()
    show(REDLINE)
    expect(screen.getByRole('heading', { name: 'Redline' })).toHaveFocus()
    cleanup()
    expect(opener).toHaveFocus()
    show(REDLINE)
    other.focus()
    cleanup()
    expect(other).toHaveFocus()
    opener.remove()
    other.remove()
  })

  it('closes with Escape', async () => {
    const onClose = vi.fn()
    show(REDLINE, {}, onClose)
    await screen.findByRole('radio', { name: /^Kaufen/ })
    await userEvent.keyboard('{Escape}')
    expect(onClose).toHaveBeenCalledOnce()
  })
})
