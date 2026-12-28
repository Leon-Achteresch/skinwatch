import { expect, it } from 'vitest'
import { addressOf } from './asset-layout'

it('hängt die Kennung des Baus nur an die eigenen Daten', () => {
  expect(addressOf('extracted/viewer/index.json', 'ab12')).toBe('extracted/viewer/index.json?v=ab12')
  expect(addressOf('blob:http://localhost/1', 'ab12')).toBe('blob:http://localhost/1')
  expect(addressOf('extracted/viewer/index.json')).toBe('extracted/viewer/index.json')
})
