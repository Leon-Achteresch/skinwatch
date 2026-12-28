import path from 'node:path'
import { fileURLToPath } from 'node:url'

const HOME = path.resolve(process.env.CS2_DIR ?? fileURLToPath(new URL('../../work', import.meta.url)))
const folder = (name) => path.resolve(process.env[`CS2_${name.toUpperCase()}`] ?? path.join(HOME, name))

export const SOURCE = folder('source')
export const EXTRACTED = folder('extracted')
export const CATALOG = folder('catalog')
export const TOOLS = folder('tools')
export const DELIVERY = folder('delivery')
export const WORK = path.join(EXTRACTED, 'work')
export const WEB = path.join(EXTRACTED, 'web')
export const VIEWER_DATA = path.join(WEB, 'extracted', 'viewer')
export const GAME_ROOT = path.join(WEB, 'extracted', 'game')

export function insideRoot(root, file) {
  const full = path.resolve(file)
  const relative = path.relative(root, full)
  if (relative === '' || relative.startsWith('..') || path.isAbsolute(relative)) throw new Error(`${full} is outside ${root}`)
  return full
}

export function parseArgs(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) throw new Error('unexpected argument ' + argv[i])
    const key = argv[i].slice(2)
    const next = argv[i + 1]
    if (next === undefined || next.startsWith('--')) args[key] = true
    else { args[key] = next; i++ }
  }
  return args
}
