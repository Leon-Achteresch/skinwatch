const DATA = 'extracted/'
export const VIEWER_DATA = `${DATA}viewer/`
export const GAME_ROOT = `${DATA}game/`

export const dataPath = (p: string): string => (p.startsWith(GAME_ROOT) ? p.slice(GAME_ROOT.length) : p)

const source = { address: '', version: globalThis.document?.documentElement.dataset.version }
export const readFrom = (address: string, version?: string) => Object.assign(source, { address, version })
export const addressOf = (file: string): string => (file.startsWith(DATA) ? `${source.address}${file}${source.version ? `?v=${source.version}` : ''}` : file)
