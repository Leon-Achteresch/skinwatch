import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { CATALOG } from './paths.mjs'

export const VANILLA = 'vanilla'
export const PIN = { repo: 'ByMykel/CSGO-API', commit: '1e191425a78389f25093e10c3e74f72da95701bf', files: ['skins.json', 'agents.json'] }
export const catalogFile = (name) => path.join(CATALOG, PIN.commit.slice(0, 7), name)

export function readCatalog() {
  const [skins, agents] = PIN.files.map((name) => {
    const file = catalogFile(name)
    if (!existsSync(file)) throw new Error(`${file} is missing: run fetch.mjs`)
    return JSON.parse(readFileSync(file, 'utf8'))
  })
  return { skins, agents }
}

export function buildList(catalog, game) {
  const list = { knives: {}, gloves: {}, agents: [], problems: [] }
  for (const skin of catalog.skins) {
    const kind = { Knives: 'knives', Gloves: 'gloves' }[skin.category?.name]
    if (!kind) continue
    const item = game.items[skin.weapon?.weapon_id]
    const kit = skin.paint_index == null ? kind === 'knives' && { name: VANILLA } : game.paint_kits[skin.paint_index]
    if (!item || !kit) { list.problems.push(skin.name); continue }
    const kits = (list[kind][item.name] ??= [])
    if (!kits.includes(kit.name)) kits.push(kit.name)
  }
  for (const agent of catalog.agents) {
    const item = game.items[agent.def_index]
    if (item) list.agents.push(item.name)
    else list.problems.push(agent.name)
  }
  return list
}
