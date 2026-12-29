import { DefaultLoadingManager } from 'three'
import { addressOf } from '@/lib/asset-layout'
import { loadAgents, DEFAULT_AGENT } from '@/lib/data/agents'
import { loadIndex, loadItem, type GloveItem, type Item, type WeaponItem } from '@/lib/data/catalog'
import { messageOf, newestOnly, Unknown, type Request, type Send } from './loads'
import { findAgent, skinFinder, type Choice } from './resolve'
import { Stage, type Part, type Plan } from './stage'
import { readStickers } from './stickers'

const FORWARDED_KEYS = new Set(['Escape', 'ArrowLeft', 'ArrowRight'])
const TURN_KEYS = new Map([['a', 1], ['d', -1]])

let lost = false
const send: Send = (message) => {
  if (parent !== window && !lost) parent.postMessage(message, '*')
}
const numberOr = (text: string | undefined, other: number) => {
  const value = Number(text)
  return text && Number.isFinite(value) ? value : other
}
const isWeapon = (part: Part<Item> | null): part is Part<WeaponItem> => part?.item.kind === 'weapon'
const isGlove = (part: Part<Item> | null): part is Part<GloveItem> => part?.item.kind === 'glove'

DefaultLoadingManager.setURLModifier(addressOf)
const catalog = loadIndex().then(skinFinder)
catalog.catch(() => {})

const partOf = async ({ item, kit }: Choice, float: string | undefined, seed: string | undefined): Promise<Part<Item>> =>
  ({ item: await loadItem(item, kit), float: numberOr(float, 0.15), seed: Math.round(numberOr(seed, 1)) })

async function planFor({ name, options }: Request): Promise<Plan> {
  const find = await catalog
  const extra = async (key: 'loadout_gloves' | 'loadout_weapon') => {
    const choice = options[key] ? find.byName(options[key]) : null
    return choice && partOf(choice, options[`${key}_float`], options[`${key}_seed`])
  }
  const agentNamed = async (wanted: string) => findAgent((await loadAgents()).agents, wanted)
  const { def, paint } = options
  const choice = def && paint ? find.byIndex(Number(def), Number(paint)) : find.byName(name)
  const agent = choice ? null : await agentNamed(name).catch(() => null)
  if (!choice && !agent) throw new Unknown(name)
  const [main, gloves, held, wearer] = await Promise.all([
    choice && partOf(choice, options.float, options.seed), extra('loadout_gloves'), extra('loadout_weapon'),
    options.loadout_agent ? agentNamed(options.loadout_agent) : null,
  ])
  const weapon = [main, held].find(isWeapon) ?? null
  const glove = [main, gloves].find(isGlove) ?? null
  const kills = options.stattrak ? Math.min(999_999, Math.max(0, Math.round(numberOr(options.stattrak, 0)))) : choice?.stattrak ? 0 : null
  const decor = { stickers: readStickers(options.stickers), nametag: options.nametag ?? '' }
  if (agent) return { view: 'agent', weapon, glove, agent: agent.id, kills, ...decor }
  if (options.view === 'fpv' && weapon) return { view: 'hands', weapon, glove, agent: wearer?.id ?? DEFAULT_AGENT, kills, ...decor }
  return isGlove(main) ? { view: 'orbit', weapon: null, glove, agent: '', kills, ...decor } : { view: 'orbit', weapon, glove: null, agent: '', kills, ...decor }
}

function start(container: HTMLElement): void {
  const stage = new Stage(container)
  if (import.meta.env.DEV) Object.assign(window, { stage })
  const load = newestOnly(planFor, (plan) => stage.show(plan), send)
  addEventListener('message', ({ source, data }: MessageEvent<({ type?: unknown } & Partial<Request>) | null>) => {
    if (source !== parent || !data) return
    if (data.type === 'cs3d:load' && typeof data.name === 'string') void load({ id: String(data.id ?? data.name), name: data.name, options: data.options ?? {} })
    if (data.type === 'cs3d:inspect') stage.inspect()
    if (data.type === 'cs3d:reset') stage.reset()
    if (data.type === 'cs3d:capture') send({ type: 'cs3d:picture', id: data.id, data: stage.capture() })
  })
  addEventListener('keydown', ({ key, altKey, ctrlKey, metaKey }) => {
    if (FORWARDED_KEYS.has(key)) send({ type: 'cs3d:key', key })
    const direction = TURN_KEYS.get(key.toLowerCase())
    if (direction && !altKey && !ctrlKey && !metaKey) stage.rotate(direction)
  })
  container.addEventListener('webglcontextlost', () => {
    send({ type: 'cs3d:lost' })
    lost = true
    location.reload()
  }, { capture: true })
  const { name = '', ...options } = Object.fromEntries(new URLSearchParams(location.search))
  if (name || options.def) void load({ id: name, name, options })
  send({ type: 'cs3d:ready' })
}

try {
  start(document.querySelector<HTMLElement>('#stage')!)
} catch (error) {
  send({ type: 'cs3d:error', id: null, code: 'webgl', message: messageOf(error) })
}
