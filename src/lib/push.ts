export interface Push {
  problem: 'unsupported' | 'install' | 'denied' | null
  enabled: boolean
  busy: boolean
  enable: () => Promise<void>
  disable: () => Promise<void>
}

export const usePush = (): Push => ({
  problem: 'unsupported',
  enabled: false,
  busy: false,
  enable: async () => undefined,
  disable: async () => undefined,
})
