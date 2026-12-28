import { expect, test, vi } from 'vitest'
import { guessDeviceName } from './deviceName'

vi.mock('@/lib/platform', () => ({ getPlatform: () => ({ device: 'browser' }) }))

const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36'

test.each([
  [`${MAC}/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15`, 0, 'Safari auf Mac'],
  [`${MAC}/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15`, 5, 'iPad'],
  [`${MAC}/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36`, 0, 'Chrome auf Mac'],
  [WINDOWS, 0, 'Chrome auf Windows'],
  [`${WINDOWS} Edg/140.0.0.0`, 0, 'Edge auf Windows'],
  [`${WINDOWS} OPR/120.0.0.0`, 0, 'Opera auf Windows'],
  ['Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0', 0, 'Firefox auf Linux'],
  ['Mozilla/5.0 (Linux; Android 16; Pixel 10) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36', 5, 'Android-Handy'],
  ['Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Mobile/15E148 Safari/604.1', 5, 'iPhone'],
  ['curl/8', 0, 'Browser'],
])('%s with %i touch points is „%s“', (userAgent, maxTouchPoints, name) => {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints })
  expect(guessDeviceName()).toBe(name)
})
