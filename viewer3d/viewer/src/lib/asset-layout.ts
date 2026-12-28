const DATA = 'extracted/'
export const VIEWER_DATA = `${DATA}viewer/`
export const GAME_ROOT = `${DATA}game/`

export const dataPath = (p: string): string => (p.startsWith(GAME_ROOT) ? p.slice(GAME_ROOT.length) : p)

const version = globalThis.document?.documentElement.dataset.version
export const addressOf = (file: string, id = version): string => (id && file.startsWith(DATA) ? `${file}?v=${id}` : file)
