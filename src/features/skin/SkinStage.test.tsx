import { act, screen, waitFor } from '@testing-library/react'
import { expect, test, vi } from 'vitest'
import { renderWithBackend } from '@/features/settings/testing'
import { SkinStage } from './SkinStage'

const page = (token: string) => `http://localhost:3000/3d/${token}/index.html`

async function show(link: () => Promise<{ url: string }>) {
  const onError = vi.fn()
  const { client } = renderWithBackend(<SkinStage name="a" picture={<p>Bild</p>} onError={onError} />, { viewer_link: link })
  await screen.findByTitle('Drehbare 3D-Ansicht')
  const frame = () => screen.queryByTitle<HTMLIFrameElement>('Drehbare 3D-Ansicht')
  const say = (...types: string[]) =>
    act(() => {
      const source = frame()!.contentWindow
      for (const type of types) window.dispatchEvent(new MessageEvent('message', { source, data: { type, id: 'a' } }))
    })
  const load = async () => {
    say('cs3d:ready')
    say('cs3d:loaded')
    await waitFor(() => expect(screen.queryByText('Bild')).toBeNull())
  }
  const renew = () =>
    act(async () => {
      await client.refetchQueries({ queryKey: ['viewer-link'] })
      await new Promise((done) => setTimeout(done))
    })
  return { frame, say, load, onError, renew }
}

test('a lost view shows the picture until it is back, after the second loss the picture stays', async () => {
  const { frame, say, load, onError } = await show(async () => ({ url: page('a') }))
  await load()
  say('cs3d:lost')
  expect(screen.getByText('Bild')).toBeInTheDocument()
  await load()
  expect(onError).not.toHaveBeenCalled()
  say('cs3d:lost')
  expect(screen.getByText('Bild')).toBeInTheDocument()
  expect(frame()).toBeNull()
  expect(onError).toHaveBeenCalledOnce()
})

test('a loss with the restart right behind it loads the skin again', async () => {
  const { frame, say, load } = await show(async () => ({ url: page('a') }))
  await load()
  const send = vi.spyOn(frame()!.contentWindow!, 'postMessage')
  say('cs3d:lost', 'cs3d:ready')
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ type: 'cs3d:load', id: 'a' }), expect.anything())
})

test('a new link starts over, a failed renewal keeps the running view', async () => {
  const link = vi.fn(async () => ({ url: page('alt') }))
  const { frame, load, renew, onError } = await show(link)
  await load()
  link.mockRejectedValueOnce(new Error('offline'))
  await renew()
  expect(frame()).toHaveAttribute('src', page('alt'))
  expect(screen.queryByText('Bild')).toBeNull()
  expect(onError).not.toHaveBeenCalled()
  link.mockResolvedValue({ url: page('neu') })
  await renew()
  expect(frame()).toHaveAttribute('src', page('neu'))
  expect(screen.getByText('Bild')).toBeInTheDocument()
  await load()
})
