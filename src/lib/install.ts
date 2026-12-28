export interface Install {
  installed: boolean
  way: 'prompt' | 'ios' | 'safari' | null
  install: () => Promise<boolean>
}

export const useInstall = (): Install => ({ installed: false, way: null, install: async () => false })
