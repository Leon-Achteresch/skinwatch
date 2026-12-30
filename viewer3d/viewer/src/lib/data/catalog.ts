import { addressOf, GAME_ROOT, VIEWER_DATA } from '../asset-layout'

export type Side = 'left' | 'right'
export type Params = Record<string, number | boolean | number[] | string>
export interface PassInputs { params: Params; textures: Record<string, string> }

export interface CatalogIndex {
  items: Record<string, { displayName: string; type: 'Weapon' | 'Knife' | 'Gloves'; defindex: number }>
  skins: { item: string; kit: string; name: string; paintIndex: number }[]
}

export interface DrawCall {
  material: string
  shader?: string
  color?: string | null
  normal?: string | null
  rough?: string | null
  ao?: string | null
  tint?: [number, number, number]
  glow?: [number, number, number]
  leftAttr?: boolean
  composite?: { uvScale: number; weaponLength: number; separateChannels: number } & Record<'ao' | 'color' | 'masks' | 'rough' | 'pos' | 'surface', string | null>
}

export interface Place { pos: number[]; rot: number[] }
type ModulePlace = (Place & { legacy?: Place }) | null
export interface StickerSpot { at: number[]; size: number; turn: number }

interface ItemData {
  type: 'Weapon' | 'Knife' | 'Gloves'
  glb: string
  meshes: Record<string, DrawCall[]>
  stattrak?: ModulePlace
  nametag?: ModulePlace
  stickers?: Record<string, (StickerSpot | null)[]>
}

type TextureFiles = Record<string, string | null | undefined>
type KitLayer = { params: Params; textures: TextureFiles } | { container: string } | { copy: [string, string, string] }
interface KitRoll { var: string; min?: number[]; max?: number[]; fixed?: boolean }
interface KitRollGroup { seed: string; vars: string[]; when: { container: string; var: string; value: string; not: boolean }[] }

interface KitData {
  floatMin: number
  floatMax: number
  legacyModel: boolean
  style: number | null
  params: Params
  textures: TextureFiles
  rolls: KitRoll[]
  rollGroups?: KitRollGroup[]
  passes?: Record<'g_tColor' | 'g_tMetalness', KitLayer[]>
  materialLayers?: KitLayer[]
  compositor?: string
}

export interface RollPlan { rolls: KitRoll[]; groups: KitRollGroup[]; fixed: Record<string, number[]>; flags: Record<string, string> }

export interface Paint {
  normal?: string
  glitter?: string
  material: Params
  passes: Record<'color' | 'rough', PassInputs>
}

interface BaseItem {
  id: string
  floatMin: number
  floatMax: number
  model: string
  drawCalls: Record<string, DrawCall[]>
  rollPlan: RollPlan
}

export interface WeaponItem extends BaseItem {
  kind: 'weapon'
  mesh: string
  paints: Record<string, Paint>
  stattrak: (Place & { knife: boolean }) | null
  nametag: Place | null
  spots: (StickerSpot | null)[]
}

export interface GloveItem extends BaseItem {
  kind: 'glove'
  params: Params
  textures: Record<string, string>
  material: Params | null
  leftAttrSides: Side[]
}

export type Item = WeaponItem | GloveItem

export const VANILLA = 'vanilla'
const POSITION_STYLES = [2, 5]

const cache = new Map<string, Promise<unknown>>()
export function readData<T>(file: string): Promise<T> {
  let known = cache.get(file)
  if (!known) {
    known = fetch(addressOf(VIEWER_DATA + file)).then((response) => {
      if (!response.ok) throw new Error(`${file}: HTTP ${response.status}`)
      return response.json()
    })
    known.catch(() => cache.delete(file))
    cache.set(file, known)
  }
  return known as Promise<T>
}

export const loadIndex = () => readData<CatalogIndex>('index.json')
export const loadItem = async (item: string, kit: string) =>
  catalogItem(`${item}|${kit}`, ...(await Promise.all([readData<ItemData>(`items/${item}.json`), readData<KitData>(`kits/${kit}.json`)])))

const inGame = (files: TextureFiles): Record<string, string> =>
  Object.fromEntries(Object.entries(files).flatMap(([name, file]) => (file ? [[name, GAME_ROOT + file]] : [])))

function applyLayers(layers: KitLayer[], sources: Record<string, { params: Params; textures: TextureFiles }>): PassInputs {
  const out: PassInputs = { params: {}, textures: {} }
  const add = ({ params, textures }: { params: Params; textures: TextureFiles }) => {
    Object.assign(out.params, params)
    Object.assign(out.textures, inGame(textures))
  }
  for (const layer of layers) {
    if ('container' in layer) {
      if (sources[layer.container]) add(sources[layer.container]!)
    } else if ('copy' in layer) {
      const [alias, from, to] = layer.copy
      const source = sources[alias]!
      if (source && from in source.params) add({ params: { [to]: source.params[from]! }, textures: {} })
      else if (source) add({ params: {}, textures: { [to]: source.textures[from] } })
    } else add(layer)
  }
  return out
}

function rollPlan({ rolls, rollGroups: groups = [], params }: KitData): RollPlan {
  const flags = groups.flatMap(({ when }) => when).flatMap(({ var: name }) => {
    const value = params[name]!
    return value === undefined || Array.isArray(value) ? [] : [[name, String(typeof value === 'boolean' ? +value : value)]]
  })
  const fixed = rolls.map(({ var: name }) => {
    const value = params[name]!
    return [name, Array.isArray(value) ? value : [typeof value === 'string' ? 0 : Number(value ?? 0)]]
  })
  return { rolls, groups, fixed: Object.fromEntries(fixed), flags: Object.fromEntries(flags) }
}

function paintOf({ style, passes, materialLayers = [] }: KitData, call: DrawCall): Paint {
  const inputs = call.composite!
  const sources = {
    composite_inputs: {
      params: {
        g_flUvScale1: inputs.uvScale, F_SEPARATE_CHANNEL_INPUTS: inputs.separateChannels,
        g_flWeaponLength1: POSITION_STYLES.includes(style ?? 0) ? inputs.weaponLength : inputs.uvScale * 36,
      },
      textures: {
        g_tAmbientOcclusion: inputs.ao, g_tColor: inputs.color, g_tMasks: inputs.masks, g_tMetalness: inputs.rough, g_tPosition: inputs.pos, g_tSurface: inputs.surface,
      },
    },
    target: { params: {}, textures: { g_tColor: call.color, g_tMetalness: call.rough, g_tNormal: call.normal, g_tAmbientOcclusion: call.ao } },
  }
  const { params: material, textures } = applyLayers(materialLayers, sources)
  return {
    material, glitter: textures.g_tGlitterNormal, normal: textures.g_tNormal ?? (call.normal ? GAME_ROOT + call.normal : undefined),
    passes: { color: applyLayers(passes!.g_tColor, sources), rough: applyLayers(passes!.g_tMetalness, sources) },
  }
}

export function catalogItem(id: string, item: ItemData, kit: KitData): Item {
  const { floatMin, floatMax } = kit
  const base = { id, floatMin, floatMax, model: GAME_ROOT + item.glb, drawCalls: item.meshes, rollPlan: rollPlan(kit) }
  if (item.type === 'Gloves') {
    const calls = Object.values(item.meshes).flat()
    const leftAttrSides = (['left', 'right'] as const).filter((side) => calls.some(({ leftAttr, material }) => leftAttr && material.endsWith(`_${side}.vmat`)))
    const layered = kit.compositor && kit.passes ? applyLayers(kit.passes.g_tColor, {}) : null
    return {
      ...base, kind: 'glove', leftAttrSides, ...(layered ?? { params: kit.params, textures: inGame(kit.textures) }),
      material: layered && applyLayers(kit.materialLayers ?? [], {}).params,
    }
  }
  const wanted = kit.legacyModel ? 'body_legacy' : 'body_hd'
  const mesh = wanted in item.meshes ? wanted : Object.keys(item.meshes).find((name) => name.startsWith('body'))!
  const painted = kit.passes ? item.meshes[mesh]!.filter((call, i) => call.composite && (i === 0 || !/scope/i.test(call.material))) : []
  const placed = (module: ModulePlace | undefined) => (mesh === 'body_legacy' && module?.legacy) || module || null
  const place = placed(item.stattrak)
  return {
    ...base, kind: 'weapon', mesh, paints: Object.fromEntries(painted.map((call) => [call.material, paintOf(kit, call)])),
    stattrak: place && { pos: place.pos, rot: place.rot, knife: item.type === 'Knife' },
    nametag: placed(item.nametag), spots: item.stickers?.[mesh] ?? [],
  }
}
