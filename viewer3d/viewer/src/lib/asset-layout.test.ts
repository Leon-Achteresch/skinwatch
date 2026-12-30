import { expect, it } from 'vitest'
import { addressOf, readFrom } from './asset-layout'

it('hängt die Kennung des Baus nur an die eigenen Daten', () => {
  expect(addressOf('extracted/viewer/index.json')).toBe('extracted/viewer/index.json')
  readFrom('', 'ab12')
  expect(addressOf('extracted/viewer/index.json')).toBe('extracted/viewer/index.json?v=ab12')
  expect(addressOf('blob:http://localhost/1')).toBe('blob:http://localhost/1')
  readFrom('https://files.test/3d/key/', 'ab12')
  expect(addressOf('extracted/viewer/index.json')).toBe('https://files.test/3d/key/extracted/viewer/index.json?v=ab12')
})
