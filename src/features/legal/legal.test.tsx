import { screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { expect, test } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { setConnection } from '@/lib/platform'
import LegalPage from './LegalPage'
import { PageLink } from './PageLink'
import { legalPage } from './page'

test.each([
  ['/impressum', 'impressum'],
  ['/datenschutz/', 'datenschutz'],
  ['/', undefined],
  ['/impressum/mehr', undefined],
  ['/datenschutzerklaerung', undefined],
])('knows which page %s is', (path, page) => {
  expect(legalPage(path)).toBe(page)
})

test('shows who runs this server, with an e-mail to write to', async () => {
  const operator = '  Alex Beispiel\nMusterweg 1\n12345 Musterstadt\nkontakt@post.example.org  '
  const { call } = renderWithBackend(<LegalPage page="impressum" />, { get_legal: async () => ({ operator, hosting: '' }) })
  expect(screen.getByRole('heading', { level: 1, name: 'Impressum' })).toBeInTheDocument()
  expect(await screen.findByText(/Musterweg 1/)).toHaveTextContent('Alex Beispiel Musterweg 1 12345 Musterstadt kontakt@post.example.org')
  expect(screen.getByRole('link', { name: 'kontakt@post.example.org' })).toHaveAttribute('href', 'mailto:kontakt@post.example.org')
  expect(screen.getByRole('link', { name: 'Impressum' })).toHaveAttribute('aria-current', 'page')
  expect(document.title).toBe('Impressum · Skinwatch')
  expect(call).toHaveBeenCalledExactlyOnceWith('get_legal')
})

test('says so when the operator left everything empty', async () => {
  renderWithBackend(<LegalPage page="impressum" />, { get_legal: async () => ({ operator: ' \n', hosting: '' }) })
  expect(await screen.findByText('Der Betreiber hat noch nichts hinterlegt.')).toBeInTheDocument()
})

test('loads the operator again after an error', async () => {
  let works = false
  renderWithBackend(<LegalPage page="impressum" />, {
    get_legal: async () => {
      if (!works) throw { code: 'offline', message: 'Der Server ist nicht erreichbar. Prüf dein Internet.' }
      return { operator: 'Alex Beispiel', hosting: '' }
    },
  })
  expect(await screen.findByRole('alert')).toHaveTextContent('Der Server ist nicht erreichbar.')
  works = true
  await userEvent.click(screen.getByRole('button', { name: 'Neu laden' }))
  expect(await screen.findByText('Alex Beispiel')).toBeInTheDocument()
})

test('the privacy page names operator, hosting, rights and everything that stays in the browser', async () => {
  renderWithBackend(<LegalPage page="datenschutz" />, { get_legal: async () => ({ operator: 'Alex Beispiel', hosting: 'Beispiel Hosting GmbH' }) })
  expect(await screen.findByText('Alex Beispiel')).toBeInTheDocument()
  expect(screen.getByText('Beispiel Hosting GmbH')).toBeInTheDocument()
  for (const needed of [
    /Art\. 6 Abs\. 1/,
    /skinwatch_session/,
    /§ 25 Abs\. 2 Nr\. 2 TDDDG/,
    /Neuigkeiten du zuletzt gelesen hast/,
    /Art\. 15 und 20 DSGVO/,
    /Art\. 21 DSGVO/,
    /Datenschutzbehörde/,
  ]) {
    expect(document.body).toHaveTextContent(needed)
  }
})

test('opens the pages in a new tab, and from a program in the browser', async () => {
  setConnection({ device: 'browser', mode: 'none', online: true })
  const { call } = renderWithBackend(<PageLink page="datenschutz">Datenschutz</PageLink>, { open_page: async () => null })
  const link = screen.getByRole('link', { name: 'Datenschutz' })
  expect(link).toHaveAttribute('href', '/datenschutz')
  expect(link).toHaveAttribute('target', '_blank')
  link.addEventListener('click', (event) => event.preventDefault(), { once: true })
  await userEvent.click(link)
  expect(call).not.toHaveBeenCalled()
})

test('a program opens the page through the system and says when that fails', async () => {
  setConnection({ device: 'ios', mode: 'none', online: true })
  const { call } = renderWithBackend(<PageLink page="impressum">Impressum</PageLink>, {
    open_page: () => Promise.reject({ code: 'internal', message: 'Die Seite ließ sich nicht öffnen.' }),
  })
  await userEvent.click(screen.getByRole('link', { name: 'Impressum' }))
  expect(call).toHaveBeenCalledExactlyOnceWith('open_page', { page: 'impressum' })
  expect(await screen.findByText('Die Seite ließ sich nicht öffnen.')).toBeInTheDocument()
})
