import '@testing-library/jest-dom/vitest'
import { cleanup } from '@testing-library/react'
import { afterEach } from 'vitest'
import { setConnection } from '@/lib/platform'

afterEach(() => {
  cleanup()
  setConnection({ device: 'mac', mode: 'local', server: null, online: true })
})
