import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { VANILLA, buildList, readCatalog } from './lib/catalog.mjs'
import { packClips, readClip } from './lib/clippack.mjs'
import { gloveClips, heldClips, WEAPONS } from './lib/clips.mjs'
import { changes, extract, pakIndex, saveCache, writeIfChanged } from './lib/extract.mjs'
import { blastOf, CASING, fireBook, groundFires, holdsOf, neat } from './lib/fire.mjs'
import { filterGlb } from './lib/glb.mjs'
import { parseKv1, parseLocalization } from './lib/kv1.mjs'
import { boneHash, parseKv3 } from './lib/kv3.mjs'
import { EXTRACTED, GAME_ROOT, VIEWER_DATA, WORK, insideRoot, parseArgs } from './lib/paths.mjs'
import { BASE_AGENTS, bodyClips, GEAR, moveClips, viewClips } from './lib/replay.mjs'
import { stickerSpots } from './lib/stickers.mjs'

const FAMILIES = ['weapons', 'knives', 'gloves', 'agents', 'animations', 'replay']
const INDEX = path.join(VIEWER_DATA, 'index.json')
const args = parseArgs(process.argv.slice(2))
const started = Date.now()

const strip = (file) => file.replace(/_c$/, '')
const workFile = (gamePath, ext = '.json') => path.join(WORK, 'files', strip(gamePath) + ext)
const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'))
const glbPath = (model) => model.replace(/\.vmdl$/, '.glb')
let rewritten = 0
const writeJson = (file, data) => {
  if (writeIfChanged(insideRoot(EXTRACTED, path.join(VIEWER_DATA, file)), JSON.stringify(data))) rewritten++
}
const failures = []
const fail = (item, kit, stage, error) => {
  const text = String(error?.message ?? error)
  failures.push({ item, kit, stage, error: text })
  console.warn(`  ${item}${kit ? ' | ' + kit : ''} (${stage}): ${text}`)
}

const asked = args.categories ? String(args.categories).split(',') : FAMILIES
const unknown = asked.filter((name) => !FAMILIES.includes(name))
if (unknown.length) throw new Error(`unknown category: ${unknown.join(', ')}`)
const families = new Set([...(existsSync(INDEX) ? readJson(INDEX).built ?? [] : []), ...asked])
if (families.has('animations')) for (const name of FAMILIES) families.add(name)

const FILES = pakIndex()
const ITEMS = path.join(WORK, 'items_game.txt')
const TEXTS = path.join(WORK, 'csgo_english.txt')
extract([
  { kind: 'raw', path: 'scripts/items/items_game.txt', out: ITEMS },
  { kind: 'raw', path: 'resource/csgo_english.txt', out: TEXTS },
], path.join(WORK, 'jobs-items'))
const GAME = parseKv1(readFileSync(ITEMS, 'utf8')).items_game
for (const kit of Object.values(GAME.paint_kits)) kit.name = kit.name.toLowerCase()
const LANGUAGE = parseLocalization(readFileSync(TEXTS))
const tr = (token) => (token ? LANGUAGE[token.replace(/^#/, '').toLowerCase()] ?? token : '')

const itemDef = (name) => {
  const [index, def] = Object.entries(GAME.items).find(([, each]) => each.name === name) ?? []
  if (!def) throw new Error('item not in items_game: ' + name)
  const chain = []
  for (let prefab = def.prefab; prefab; prefab = GAME.prefabs[prefab]?.prefab) chain.unshift(GAME.prefabs[prefab] ?? {})
  return { index: Number(index), ...Object.assign({}, ...chain), ...def }
}
const paintKit = (name) => {
  const [index, kit] = Object.entries(GAME.paint_kits).find(([, each]) => each.name === name) ?? []
  if (!kit) throw new Error('paint kit not in items_game: ' + name)
  return { index: Number(index), ...kit }
}
const GEMS = { ruby: 'Ruby', sapphire: 'Sapphire', blackpearl: 'Black Pearl', emerald: 'Emerald' }
const kitDisplayName = (kit) => {
  const name = tr(kit.description_tag)
  const phase = /_phase(\d)/.exec(kit.name)?.[1]
  const gem = /^am_(ruby|sapphire|blackpearl|emerald)_marbleized/.exec(kit.name)?.[1]
  return phase ? `${name} (Phase ${phase})` : gem ? `${name} (${GEMS[gem]})` : name
}

function weaponKits() {
  const names = Object.values(GAME.items).map(({ name }) => name).filter((name) => /^weapon_(?!knife|bayonet|c4$)/.test(name ?? ''))
  const byLength = [...new Set(names)].sort((a, b) => b.length - a.length)
  const kits = new Set(Object.values(GAME.paint_kits).map(({ name }) => name))
  const found = {}
  for (const file of FILES.keys()) {
    const label = /^panorama\/images\/econ\/default_generated\/(.+)_light_png\.vtex_c$/.exec(file)?.[1]
    const item = label && byLength.find((name) => label.startsWith(name + '_'))
    const kit = item && label.slice(item.length + 1)
    if (kits.has(kit)) (found[item] ??= []).push(kit)
  }
  return Object.fromEntries(Object.keys(found).sort().map((name) => [name, found[name].sort()]))
}

const list = buildList(readCatalog(), GAME)
const kitsFor = (item, names) => names.flatMap((name) => {
  if (name === VANILLA) return [{ name, index: 0, vanilla: true }]
  try { return [paintKit(name)] } catch (error) { fail(item, name, 'items_game', error); return [] }
})
const group = (family, all) => (families.has(family) ? Object.entries(all).map(([name, kits]) => ({ def: itemDef(name), kits: kitsFor(name, kits) })) : [])
let weapons = group('weapons', weaponKits())
let knives = group('knives', list.knives)
let gloves = group('gloves', list.gloves)
let agents = families.has('agents') ? list.agents.map(itemDef) : []
const gear = families.has('replay') ? GEAR.map(itemDef) : []
const baseAgents = families.has('replay') ? BASE_AGENTS : []
const guns = families.has('replay') ? Object.keys(WEAPONS).map(itemDef) : []
const casings = guns.length ? [...FILES.keys()].filter((file) => CASING.test(file)).map(strip) : []

const compmats = new Map()
for (const file of FILES.keys()) if (file.endsWith('.vcompmat_c')) compmats.set(path.posix.basename(file), [...(compmats.get(path.posix.basename(file)) ?? []), strip(file)])
const keepKits = (groups, stage, check) => {
  for (const each of groups) each.kits = each.kits.filter((kit) => {
    if (kit.vanilla) return true
    try { check(kit); return true } catch (error) { fail(each.def.name, kit.name, stage, error); return false }
  })
}
const findCompmat = (folder) => (kit) => {
  const found = (compmats.get(`${kit.name}.vcompmat_c`) ?? []).filter((file) => file.startsWith(folder))
  if (found.length !== 1) throw new Error(`${found.length} vcompmat files under ${folder}`)
  kit.compmat = found[0]
}
keepKits([...weapons, ...knives], 'vcompmat', findCompmat('weapons/paints/'))
keepKits(gloves, 'vcompmat', findCompmat('gloves/paints/'))

const statTrakModels = weapons.length || knives.length ? [...FILES.keys()].filter((file) => /stat_?trak[^/]*\.vmdl_c$/i.test(file)).map(strip) : []
const nameTagModels = weapons.length || knives.length ? ['weapons/models/shared/nametag/nametag_module.vmdl'] : []
const models = [...new Set([...[...knives, ...weapons, ...gloves].map(({ def }) => def.model_player), ...[...agents, ...baseAgents, ...gear].map((each) => each.model_player), ...statTrakModels, ...nameTagModels, ...casings])]
{
  const entries = extract(models.map((model) => ({ kind: 'model', path: model, out: path.join(GAME_ROOT, model.replace(/\.vmdl$/, '.json')) })), path.join(WORK, 'jobs-models'))
  const isGood = ({ name, model_player: model }) => {
    const { error } = entries.get(model)
    if (error) fail(name, null, 'model', error)
    return !error
  }
  knives = knives.filter(({ def }) => isGood(def))
  weapons = weapons.filter(({ def }) => isGood(def))
  gloves = gloves.filter(({ def }) => isGood(def))
  agents = agents.filter(isGood)
}
const modelInfo = (model) => readJson(path.join(GAME_ROOT, model.replace(/\.vmdl$/, '.json')))

const held = {}
let handClips = null
if (families.has('animations')) {
  for (const [isKnife, groups] of [[true, knives], [false, weapons]]) for (const { def } of groups) {
    const clips = heldClips(FILES, def, isKnife)
    if (clips) held[def.name] = { model: def.model_player, ...clips }
    else fail(def.name, null, 'clips', 'no idle clip')
  }
  handClips = gloveClips(FILES)
  const wanted = [...Object.values(held).flatMap(({ idle, inspect, draw }) => [idle, inspect, draw]), ...Object.values(handClips ?? {})].filter(Boolean)
  const entries = extract([...new Set(wanted)].map((clip) => ({ kind: 'clip', path: clip, out: workFile(clip) })), path.join(WORK, 'jobs-clips'))
  const isGood = (clip) => clip && !entries.get(clip).error
  for (const [item, clips] of Object.entries(held)) {
    if (!isGood(clips.inspect)) clips.inspect = null
    if (!isGood(clips.draw)) clips.draw = null
    if (isGood(clips.idle)) continue
    fail(item, null, 'clips', entries.get(clips.idle).error)
    delete held[item]
  }
  if (!Object.values(handClips ?? {}).every(isGood)) handClips = null
}

const allGroups = () => [...knives, ...weapons, ...gloves]
const allKits = () => allGroups().flatMap(({ kits }) => kits.filter((kit) => !kit.vanilla))
const documents = new Map()
const loadDocuments = (paths, jobs) => {
  const todo = [...new Set(paths)].filter((file) => !documents.has(file))
  const entries = extract(todo.map((file) => ({ kind: 'kv', path: file, out: workFile(file) })), path.join(WORK, jobs))
  for (const file of todo) documents.set(file, entries.get(file).error ? null : readJson(entries.get(file).out))
}
const ownProcedures = (document) => (document?.m_Points ?? []).flatMap((point) => point.m_vecCompositeMaterialAssemblyProcedures ?? [])
const includesOf = (procedure) => (procedure.m_vecCompMatIncludes ?? []).map(strip)
function allProcedures(compmat) {
  const document = documents.get(compmat)
  if (!document) throw new Error(`${compmat} could not be read`)
  return ownProcedures(document).flatMap((procedure) => [...includesOf(procedure).flatMap(allProcedures), procedure])
}
loadDocuments(allKits().map((kit) => kit.compmat), 'jobs-kits')
for (;;) {
  const missing = [...documents.values()].flatMap(ownProcedures).flatMap(includesOf).filter((file) => !documents.has(file))
  if (!missing.length) break
  loadDocuments(missing, 'jobs-includes')
}

const materials = new Map()
const loadMaterials = (paths, jobs) => {
  const todo = [...new Set(paths.map(strip))].filter((file) => !materials.has(file))
  const entries = extract(todo.map((file) => ({ kind: 'material', path: file, out: workFile(file) })), path.join(WORK, jobs))
  for (const file of todo) if (!entries.get(file).error) materials.set(file, readJson(entries.get(file).out))
}
function containersOf(procedures) {
  const found = {}
  for (const container of procedures.flatMap((procedure) => procedure.m_vecCompositeInputContainers ?? [])) {
    const before = found[container.m_strAlias]
    const variables = before && container.m_vecLooseVariables && new Map([...(before.m_vecLooseVariables ?? []), ...container.m_vecLooseVariables].map((each) => [each.m_strName, each]))
    found[container.m_strAlias] = variables ? { ...before, ...container, m_vecLooseVariables: [...variables.values()] } : container
  }
  return found
}
keepKits(allGroups(), 'vcompmat', (kit) => {
  kit.procedures = allProcedures(kit.compmat)
  kit.containers = containersOf(kit.procedures)
  const { paint, paint_compositor: compositor } = kit.containers
  const variable = (paint?.m_vecLooseVariables ?? []).find((each) => each.m_nVariableType === 'LOOSE_VARIABLE_TYPE_RESOURCE_MATERIAL')
  kit.paint = strip(paint?.m_strSpecificContainerMaterial ?? variable?.m_strResourceMaterial ?? '')
  if (!kit.paint) throw new Error('no paint material in its vcompmat')
  kit.compositor = compositor?.m_strSpecificContainerMaterial ? strip(compositor.m_strSpecificContainerMaterial) : null
})
const compositeInputs = (material) => (material?.attributes?.composite_inputs ? strip(material.attributes.composite_inputs) : null)
const modelMaterials = models.filter((model) => existsSync(path.join(GAME_ROOT, glbPath(model)))).flatMap((model) => modelInfo(model).meshes.flatMap((mesh) => mesh.drawCalls.map((call) => call.material)))
loadMaterials([...allKits().flatMap((kit) => [kit.paint, kit.compositor].filter(Boolean)), ...modelMaterials], 'jobs-materials')
keepKits(allGroups(), 'material', (kit) => {
  if (!materials.has(kit.paint)) throw new Error(`${kit.paint} could not be read`)
})
loadMaterials(modelMaterials.map((file) => compositeInputs(materials.get(strip(file)))).filter(Boolean), 'jobs-inputs')

const settingsFile = (file) => path.join(WORK, 'settings', file + '.json')
const settingsOf = (files) => {
  const entries = extract(files.map((file) => ({ kind: 'kv', path: file, out: settingsFile(file) })), path.join(WORK, 'jobs-fire'))
  return files.map((file) => [file, entries.get(file).error ? {} : readJson(settingsFile(file))])
}
const fire = fireBook(guns.map((def) => [def.name, { hands: viewClips(FILES, def.name, def.model_player), body: bodyClips(FILES, def.name, def.model_player) }]), settingsOf)
const ground = groundFires(settingsOf)
const blast = blastOf(settingsOf)
const fireSheets = [...new Set([...fire.sheets, ...Object.values(ground.sheets), ...blast.sheets])]

const looseTextureFiles = (container) => Object.fromEntries((container?.m_vecLooseVariables ?? [])
  .filter((each) => /RESOURCE_TEXTURE/.test(each.m_nVariableType ?? '') && each.m_strTextureRuntimeResourcePath)
  .map((each) => [each.m_strName, strip(each.m_strTextureRuntimeResourcePath)]))

const wanted = new Set([
  ...[...materials.values()].flatMap((material) => Object.values(material.textures).map(strip)),
  ...allKits().flatMap((kit) => Object.values(kit.containers).flatMap((container) => Object.values(looseTextureFiles(container)))),
])
const available = [...wanted, ...fireSheets].filter((file) => FILES.has(file + '_c'))
if (args.plan) {
  writeFileSync(String(args.plan), available.map((file) => file + '_c').sort().join('\n') + '\n')
  saveCache()
  console.log(`${available.length} Texturen in ${args.plan}`)
  process.exit(0)
}
const textureFiles = new Map()
const averages = {}
for (const [file, entry] of extract(available.filter((file) => wanted.has(file)).map((file) => ({ kind: 'texture', path: file, out: path.join(GAME_ROOT, file.replace(/\.vtex$/, '.png')) })), path.join(WORK, 'jobs-textures'))) {
  if (entry.error) { console.warn(`  ${file}: ${entry.error}`); continue }
  const image = path.relative(GAME_ROOT, entry.out)
  textureFiles.set(file, image)
  if (entry.reflectivity) averages[image] = entry.reflectivity.map((x) => Math.round(x * 1e5) / 1e5)
}
const tex = (file) => (file ? textureFiles.get(strip(file)) ?? null : null)

const AXES = ['X', 'Y', 'Z', 'W']
const single = (value) => (Array.isArray(value) && value.length === 1 ? value[0] : value)
function looseValue(variable) {
  const type = variable.m_nVariableType
  const size = /FLOAT(\d)/.exec(type)?.[1]
  if (size) return single(AXES.slice(0, Number(size)).map((axis) => variable[`m_flValueFloat${axis}`] ?? 0))
  if (/COLOR4/.test(type)) return [0, 1, 2, 3].map((i) => Math.round(((variable.m_cValueColor4?.[i] ?? 255) / 255) * 1e6) / 1e6)
  if (/INTEGER/.test(type)) return variable.m_nValueIntX ?? 0
  if (/BOOLEAN/.test(type)) return variable.m_bValueBoolean ? 1 : 0
  return null
}
const looseParams = (container) => Object.fromEntries((container?.m_vecLooseVariables ?? []).map((each) => [each.m_strName, looseValue(each)]).filter(([, value]) => value !== null))
const looseTextures = (container) => Object.fromEntries(Object.entries(looseTextureFiles(container)).map(([name, file]) => [name, tex(file)]).filter(([, file]) => file))
function looseBounds(variable) {
  if (!variable?.m_bHasFloatBounds) return null
  const axes = AXES.slice(0, Number(/FLOAT(\d)/.exec(variable.m_nVariableType)?.[1] ?? 1))
  return { min: axes.map((axis) => variable[`m_flValueFloat${axis}_Min`] ?? 0), max: axes.map((axis) => variable[`m_flValueFloat${axis}_Max`] ?? 1) }
}
const everyMutator = (mutators) => (mutators ?? []).flatMap((each) => [each, ...everyMutator(each.m_vecConditionalMutators)])

function kitRolls(kit) {
  const rolls = []
  const rollGroups = []
  for (const mutator of kit.procedures.flatMap((procedure) => everyMutator(procedure.m_vecPropertyMutators))) {
    if (mutator.m_nMutatorCommandType !== 'COMP_MAT_PROPERTY_MUTATOR_RANDOM_ROLL_INPUT_VARIABLES') continue
    const vars = (mutator.m_vecRandomRollInputVars_InputVarsToRoll ?? []).map((spec) => {
      const [alias, name, parts = 'x'] = spec.split('.')
      const bounds = looseBounds((kit.containers[alias]?.m_vecLooseVariables ?? []).find((each) => each.m_strName === name))
      rolls.push(bounds ? { var: name, min: bounds.min.slice(0, parts.length), max: bounds.max.slice(0, parts.length) } : { var: name, fixed: true })
      return `${name}.${parts}`
    })
    const when = (mutator.m_vecConditions ?? []).filter((condition) => condition.m_nMutatorCondition.endsWith('VALUE_EQUALS')).map((condition) => ({
      container: condition.m_strMutatorConditionContainerName, var: condition.m_strMutatorConditionContainerVarName,
      value: condition.m_strMutatorConditionContainerVarValue, not: condition.m_bPassWhenTrue === false,
    }))
    rollGroups.push({ seed: (mutator.m_strRandomRollInputVars_SeedInputVar ?? '').split('.').pop() || 'g_nRandomSeed', vars, when })
  }
  return { rolls, rollGroups }
}

const materialParams = ({ ints, floats, vectors }) => ({
  ...ints, ...floats, ...Object.fromEntries(Object.entries(vectors).map(([name, value]) => [name, /^g_vColor\d$/.test(name) ? value.slice(0, 3) : value])),
})
const materialTextures = ({ textures }) => Object.fromEntries(Object.entries(textures).filter(([, file]) => tex(file)).map(([name, file]) => [name, tex(file)]))
const literalOf = (material) => ({ params: materialParams(material), textures: materialTextures(material) })

function kitPasses(kit, paintMaterial) {
  const paint = literalOf(paintMaterial)
  const source = (alias) => {
    if (alias === 'paint') return { literal: paint }
    if (alias === 'target' || alias === 'composite_inputs') return { ref: alias }
    const container = kit.containers[alias]
    const specific = container?.m_strSpecificContainerMaterial && materials.get(strip(container.m_strSpecificContainerMaterial))
    if (specific) return { literal: literalOf(specific) }
    return container?.m_vecLooseVariables ? { literal: { params: looseParams(container), textures: looseTextures(container) } } : null
  }
  const holds = (condition) => {
    const literal = source(condition.m_strMutatorConditionContainerName)?.literal
    const name = condition.m_strMutatorConditionContainerVarName
    const type = condition.m_nMutatorCondition
    if (!literal || !/VALUE_(EXISTS|EQUALS)$/.test(type)) return false
    const result = type.endsWith('VALUE_EXISTS') ? name in literal.params || name in literal.textures : String(literal.params[name]) === condition.m_strMutatorConditionContainerVarValue
    return result === (condition.m_bPassWhenTrue !== false)
  }
  const layerOf = (found) => (found?.literal ? [found.literal] : found ? [{ container: found.ref }] : [])
  const layersFor = (instructions, initial) => {
    const layers = initial ? layerOf(source(initial)) : []
    for (const each of instructions ?? []) {
      if (!(each.m_vecConditions ?? []).every(holds)) continue
      const type = each.m_nMutatorCommandType
      if (type === 'COMP_MAT_PROPERTY_MUTATOR_COPY_MATCHING_KEYS') layers.push(...layerOf(source(each.m_strCopyMatchingKeys_InputContainerSrc)))
      else if (type === 'COMP_MAT_PROPERTY_MUTATOR_COPY_PROPERTY') {
        const { literal, ref } = source(each.m_strCopyProperty_InputContainerSrc) ?? {}
        const from = each.m_strCopyProperty_InputContainerProperty
        const to = each.m_strCopyProperty_TargetProperty
        if (ref) layers.push({ copy: [ref, from, to] })
        else if (literal && from in literal.params) layers.push({ params: { [to]: literal.params[from] }, textures: {} })
        else if (literal?.textures[from]) layers.push({ params: {}, textures: { [to]: literal.textures[from] } })
      } else if (type === 'COMP_MAT_PROPERTY_MUTATOR_SET_VALUE') {
        const value = looseValue(each.m_nSetValue_Value)
        if (value !== null) layers.push({ params: { [each.m_nSetValue_Value.m_strName]: value }, textures: {} })
      }
    }
    return layers
  }
  const passes = {}
  const materialLayers = []
  for (const mutator of kit.procedures.flatMap((procedure) => procedure.m_vecPropertyMutators ?? [])) {
    const type = mutator.m_nMutatorCommandType
    if (type === 'COMP_MAT_PROPERTY_MUTATOR_GENERATE_TEXTURE') passes[mutator.m_strGenerateTexture_TargetParam] = layersFor(mutator.m_vecTexGenInstructions, mutator.m_strGenerateTexture_InitialContainer)
    else if (type === 'COMP_MAT_PROPERTY_MUTATOR_COPY_PROPERTY' || type === 'COMP_MAT_PROPERTY_MUTATOR_SET_VALUE') materialLayers.push(...layersFor([mutator]))
  }
  return { paint, passes, materialLayers }
}

function drawCall(file) {
  const name = strip(file)
  const material = materials.get(name)
  if (!material) return { material: name, missing: true }
  const { textures, vectors, floats, ints, shader } = material
  const call = { material: name, shader, color: tex(textures.g_tColor ?? textures.g_tColorA), normal: tex(textures.g_tNormal ?? textures.g_tNormalA), rough: tex(textures.g_tMetalness), ao: tex(textures.g_tAmbientOcclusion) }
  if (material.intAttributes?.left) call.leftAttr = true
  if (ints?.F_ADDITIVE_BLEND) call.glow = (vectors.g_vSelfIllumTint ?? [1, 1, 1]).slice(0, 3)
  const amount = floats.g_flModelTintAmount ?? 1
  const tint = vectors.g_vColorTint?.slice(0, 3)
  if (tint && amount > 0 && tint.some((x) => x !== 1)) call.tint = tint.map((x) => 1 - amount + x * amount)
  const inputs = materials.get(compositeInputs(material))
  if (inputs) call.composite = {
    uvScale: inputs.floats.g_flUvScale1 ?? 1, weaponLength: inputs.floats.g_flWeaponLength1 ?? 32, separateChannels: inputs.ints.F_SEPARATE_CHANNEL_INPUTS ?? 0,
    ao: tex(inputs.textures.g_tAmbientOcclusion), color: tex(inputs.textures.g_tColor), masks: tex(inputs.textures.g_tMasks),
    rough: tex(inputs.textures.g_tMetalness), pos: tex(inputs.textures.g_tPosition), surface: tex(inputs.textures.g_tSurface),
  }
  return call
}
const meshDrawCalls = (info) => Object.fromEntries(info.meshes.map((mesh) => [mesh.name, mesh.drawCalls.map((call) => drawCall(call.material))]))

const multiply = ([x, y, z, w], [a, b, c, d]) => [w * a + x * d + y * c - z * b, w * b - x * c + y * d + z * a, w * c + x * b - y * a + z * d, w * d - x * a - y * b - z * c]
const rotate = (q, v) => multiply(multiply(q, [...v, 0]), [-q[0], -q[1], -q[2], q[3]]).slice(0, 3)
const compose = (at, turn, position, rotation) => [rotate(turn, position).map((x, i) => x + at[i]), multiply(turn, rotation)]
function bonePlace({ parents, pos, rot }, bone) {
  const chain = []
  for (let i = bone; i >= 0; i = parents[i]) chain.unshift(i)
  return chain.reduce(([at, turn], i) => compose(at, turn, pos[i], rot[i]), [[0, 0, 0], [0, 0, 0, 1]])
}

function twistConstraints({ keyValueText, skeleton: { bones } }) {
  if (!keyValueText) return []
  const names = new Map(bones.map((name) => [boneHash(name), name]))
  return (parseKv3(keyValueText).BoneConstraintList ?? []).filter((each) => each._class === 'CTiltTwistConstraint').flatMap((each) => {
    const target = each.m_targets?.[0], slave = each.m_slaves?.[0]
    const bone = names.get(slave?.m_nBoneHash), of = names.get(target?.m_nBoneHash)
    return bone && of ? [{ bone, target: of, weight: slave.m_flWeight * (target.m_flWeight ?? 1), targetAxis: each.m_nTargetAxis ?? 0, axis: each.m_nSlaveAxis ?? 0, offset: target.m_qOffset }] : []
  })
}
const skeletonOf = (info) => {
  const { bones, parents, pos, rot } = info.skeleton
  return { bones, parents, pos, rot, twists: twistConstraints(info) }
}

const holders = [...weapons, ...knives].map(({ def }) => def.model_player)
const attachments = extract(holders.map((model) => ({ kind: 'attachments', path: model, out: workFile(model, '.attachments.json') })), path.join(WORK, 'jobs-attachments'))
function pointsIn(value) {
  if (!value || typeof value !== 'object') return []
  if (typeof value.m_name === 'string' && (value.m_influenceNames || value.m_vInfluenceOffsets)) return [value]
  return Object.values(value).flatMap(pointsIn)
}
function modulePoint(model, name) {
  const entry = attachments.get(model)
  if (entry.error) return null
  const data = readJson(entry.out)
  const points = pointsIn(data)
  const place = (pattern) => {
    const point = points.find(({ m_name: name }) => pattern.test(name))
    if (!point) return null
    const [at, turn] = bonePlace(data.skeleton, data.skeleton.bones.indexOf(point.m_influenceNames?.[0]))
    const [pos, rot] = compose(at, turn, point.m_vInfluenceOffsets?.[0] ?? [0, 0, 0], point.m_vInfluenceRotations?.[0] ?? [0, 0, 0, 1])
    return { pos: pos.map((x) => +x.toFixed(4)), rot: rot.map((x) => +x.toFixed(6)) }
  }
  const main = place(new RegExp(`^${name}$`, 'i'))
  const legacy = place(new RegExp(`^${name}_legacy$`, 'i'))
  return main && { ...main, ...(legacy && { legacy }) }
}

function weaponKit(kit) {
  const paintMaterial = materials.get(kit.paint)
  const { paint, passes, materialLayers } = kitPasses(kit, paintMaterial)
  const containers = Object.values(kit.containers)
  const params = Object.assign({}, paint.params, ...containers.map(looseParams))
  return {
    displayName: kitDisplayName(kit), index: kit.index, floatMin: Number(kit.wear_remap_min ?? 0), floatMax: Number(kit.wear_remap_max ?? 1),
    legacyModel: kit.use_legacy_model === '1', shader: paintMaterial.shader,
    style: paintMaterial.ints.F_PAINT_STYLE ?? params.F_PAINT_STYLE ?? (paintMaterial.shader === 'csgo_customweapon.vfx' ? 0 : null),
    params, textures: Object.assign({}, paint.textures, ...containers.map(looseTextures)), ...kitRolls(kit), passes, materialLayers,
  }
}
function sharedWear() {
  for (const kit of allKits()) {
    const { g_tWear: wear, g_tGrunge: grunge } = materials.get(kit.paint).textures
    if (tex(wear) && tex(grunge)) return { g_tWear: tex(wear), g_tGrunge: tex(grunge) }
  }
  return {}
}
const vanillaKit = () => ({
  displayName: 'Vanilla', index: 0, floatMin: 0, floatMax: 1, legacyModel: false, shader: null, style: null, params: {}, textures: sharedWear(), rolls: [],
})
const averaged = new Set()
function gloveKit(kit) {
  const paintMaterial = materials.get(kit.paint)
  const { rolls, rollGroups } = kitRolls(kit)
  const common = {
    displayName: kitDisplayName(kit), index: kit.index, floatMin: Number(kit.wear_remap_min ?? 0.06), floatMax: Number(kit.wear_remap_max ?? 0.8),
    legacyModel: false, shader: 'csgo_customglove.vfx', style: null,
  }
  if (!kit.compositor) return { ...common, shader: paintMaterial.shader, params: materialParams(paintMaterial), textures: materialTextures(paintMaterial), rolls }
  const { passes, materialLayers } = kitPasses(kit, paintMaterial)
  for (const layer of passes.g_tColor) for (const file of Object.values(layer.textures ?? {})) averaged.add(file)
  return {
    ...common, params: Object.assign({}, ...Object.values(kit.containers).map(looseParams)), textures: {}, rolls, rollGroups,
    passes: { g_tColor: passes.g_tColor }, materialLayers, compositor: kit.compositor,
  }
}

const index = { built: FAMILIES.filter((name) => families.has(name)), items: {}, skins: [] }
const armsModels = {}
for (const [type, groups] of [['Knife', knives], ['Weapon', weapons], ['Gloves', gloves]]) for (const { def, kits } of groups) {
  const model = def.model_player
  const info = modelInfo(model)
  const displayName = tr(def.item_name)
  index.items[def.name] = { displayName, type, defindex: def.index }
  writeJson(`items/${def.name}.json`, {
    displayName, type, class: def.name, glb: glbPath(model), meshes: meshDrawCalls(info), ...(type !== 'Gloves' && {
      stattrak: modulePoint(model, 'stat_?trac?k'), nametag: modulePoint(model, 'nametag'), stickers: stickerSpots(info.keyValueText),
    }),
  })
  if (type === 'Gloves') armsModels[model] = skeletonOf(info)
  for (const kit of kits) {
    try {
      const data = kit.vanilla ? vanillaKit() : type === 'Gloves' ? gloveKit(kit) : weaponKit(kit)
      writeJson(`kits/${kit.name}.json`, data)
      index.skins.push({ item: def.name, kit: kit.name, name: data.displayName, paintIndex: kit.index })
    } catch (error) { fail(def.name, kit.name, 'kit', error) }
  }
}
writeJson('index.json', index)
writeJson('texture_average.json', Object.fromEntries([...averaged].sort().filter((file) => averages[file]).map((file) => [file, averages[file]])))
writeJson('stattrak.json', Object.fromEntries(statTrakModels.map((model) => [/knife/.test(model) ? 'knife' : 'weapon', { glb: glbPath(model), drawCalls: Object.values(meshDrawCalls(modelInfo(model))).flat() }])))
for (const model of nameTagModels) writeJson('nametag.json', { glb: glbPath(model), drawCalls: Object.values(meshDrawCalls(modelInfo(model))).flat() })

function describeAgents(all) {
  const found = { agents: [], models: {} }
  for (const agent of all) {
    const body = glbPath(agent.model_player)
    const glb = body.replace(/\.glb$/, '.fp.glb')
    const key = path.basename(agent.model_player, '.vmdl')
    try {
      filterGlb(path.join(GAME_ROOT, body), insideRoot(EXTRACTED, path.join(GAME_ROOT, glb)), (name) => /\.firstperson_[^.]*$/.test(name))
    } catch (error) { fail(agent.name, null, 'first-person model', error); continue }
    const info = modelInfo(agent.model_player)
    found.models[key] = { glb, body, skeleton: skeletonOf(info), drawCalls: meshDrawCalls(info) }
    found.agents.push({ id: agent.name, index: agent.index, name: agent.item_name ? tr(agent.item_name) : '', model: key, team: agent.team ?? (agent.used_by_classes?.terrorists ? 't' : 'ct') })
  }
  return found
}
if (families.has('agents')) writeJson('agents.json', describeAgents(agents))

if (families.has('animations')) {
  const write = (file, data) => writeJson(`firstperson/${file}`, data)
  const indexes = { poses: {}, idle: {}, inspect: {}, draw: {} }
  const skeletons = {}, binds = {}
  const first = (tracks) => tracks.map(([position, rotation]) => [position.slice(0, 3), rotation.slice(0, 4), 1])
  for (const [item, { model, idle, inspect, draw }] of Object.entries(held)) {
    const info = modelInfo(model)
    skeletons[glbPath(model)] = skeletonOf(info)
    binds[item] = bonePlace(info.skeleton, Math.max(0, info.skeleton.bones.indexOf('weapon_offset')))
    const weaponTrack = ({ secondary }) => {
      const tracks = secondary.filter(({ skeletonName }) => /skeletons\/weapons\//.test(skeletonName))
      return tracks.find(({ skeletonName }) => path.basename(model, '.vmdl').endsWith('_' + path.basename(skeletonName, '.vnmskel'))) ?? tracks[0]
    }
    const asClip = (file) => {
      const clip = readJson(workFile(file))
      const weapon = weaponTrack(clip)
      return {
        clip: path.basename(file, '.vnmclip'), duration: clip.duration, frames: clip.frames, viewmodel: { bones: clip.bones, parents: clip.parents, tracks: clip.tracks },
        ...(clip.additive && { additive: true }),
        ...(weapon && { weapon: { bones: weapon.bones, parents: weapon.parents, tracks: weapon.tracks, skeleton: weapon.skeletonName } }),
      }
    }
    const pose = asClip(idle)
    const { viewmodel, weapon } = pose
    const poseFile = `poses/${item}.json`
    write(poseFile, {
      clip: pose.clip, viewmodel: { bones: viewmodel.bones, parents: viewmodel.parents, pose: first(viewmodel.tracks) },
      ...(weapon && { weapon: { bones: weapon.bones, parents: weapon.parents, pose: first(weapon.tracks), skeleton: weapon.skeleton } }),
    })
    indexes.poses[item] = poseFile
    write(`idle/${item}.json`, pose)
    indexes.idle[poseFile] = `${item}.json`
    for (const [kind, clip] of Object.entries({ inspect, draw })) if (clip) {
      write(`${kind}/${item}.json`, asClip(clip))
      indexes[kind][item] = `${item}.json`
    }
  }
  for (const [name, file] of Object.entries(handClips ?? {})) {
    const { duration, frames, bones, parents, tracks } = readJson(workFile(file))
    write(`inspect/${name}.json`, { clip: path.basename(file, '.vnmclip'), duration, frames, viewmodel: { bones, parents, tracks } })
    indexes.inspect[name] = `${name}.json`
  }
  write('index.json', indexes.poses)
  for (const kind of ['idle', 'inspect', 'draw']) write(`${kind}_index.json`, indexes[kind])
  write('weapon_skeletons.json', skeletons)
  write('weapon_binds.json', binds)
  write('arms_models.json', armsModels)
  write('arms.json', Object.values(armsModels)[0])
}

if (families.has('replay')) {
  const things = Object.fromEntries(gear.map((def) => {
    const info = modelInfo(def.model_player)
    return [def.name, { index: def.index, glb: glbPath(def.model_player), meshes: meshDrawCalls(info), skeleton: skeletonOf(info) }]
  }))
  writeJson('replay/gear.json', { items: things, ...describeAgents(baseAgents) })
  const pictures = extract(fireSheets.map((file) => ({ kind: 'sheet', path: file, out: path.join(GAME_ROOT, file.replace(/\.vtex$/, '.json')) })), path.join(WORK, 'jobs-fire-sheets'))
  const grips = extract(guns.map((def) => ({ kind: 'attachments', path: def.model_player, out: workFile(def.model_player, '.attachments.json') })), path.join(WORK, 'jobs-fire-attachments'))
  const sheetOf = (file) => ({ file: file.replace(/\.vtex$/, '.png'), rows: readJson(pictures.get(file).out).sequences.map(({ frames }) => frames.map((frame) => frame.slice(0, 4).map(neat))) })
  const sheetsByName = (files) => Object.fromEntries(files.map((file) => [path.basename(file, '.vtex'), sheetOf(file)]))
  writeJson('replay/fire.json', {
    guns: Object.fromEntries(guns.map((def) => [def.name, { ...fire.guns[def.name], holds: holdsOf(readJson(grips.get(def.model_player).out)) }])),
    systems: fire.systems,
    sheets: sheetsByName(fire.sheets),
    ground: { ramps: ground.ramps, sheets: Object.fromEntries(Object.entries(ground.sheets).map(([part, file]) => [part, sheetOf(file)])) },
    blast: { ...blast, sheets: sheetsByName(blast.sheets) },
    casings: Object.fromEntries(casings.map((model) => [path.basename(model, '.vmdl'), { glb: glbPath(model), meshes: meshDrawCalls(modelInfo(model)) }])),
  })
  const worn = [...gear, ...Object.keys(list.knives).map(itemDef), ...guns]
  const packs = [
    ...worn.map((def) => [`hands/${def.name}`, viewClips(FILES, def.name, def.model_player)]),
    ...worn.map((def) => [`body/${def.name}`, bodyClips(FILES, def.name, def.model_player)]),
    ...moveClips(FILES).map(([name, clips]) => [`body/${name}`, clips]),
  ].filter(([, clips]) => clips.length)
  const files = [...new Set(packs.flatMap(([, clips]) => clips.map(([, file]) => file)))]
  extract(files.map((file) => ({ kind: 'clip', path: file, out: workFile(file) })), path.join(WORK, 'jobs-replay'))
  extract(files.map((file) => ({ kind: 'kv', path: file, out: settingsFile(file) })), path.join(WORK, 'jobs-replay-settings'))
  for (const [name, clips] of packs) {
    const packed = packClips(clips.map(([short, file]) => [short, readClip(workFile(file), settingsFile(file))]))
    if (writeIfChanged(insideRoot(EXTRACTED, path.join(VIEWER_DATA, 'replay', `${name}.bin`)), packed)) rewritten++
  }
}

saveCache()
const count = (groups) => Object.fromEntries(groups.map(({ def, kits }) => [def.name, kits.length]))
const missing = [...wanted].filter((file) => !textureFiles.has(file)).sort()
writeIfChanged(path.join(WORK, 'build-report.json'), JSON.stringify({
  weapons: count(weapons), knives: count(knives), gloves: count(gloves), agents: agents.length, failures, notInGame: list.problems, missingTextures: missing,
}, null, 1))
console.log(`${Object.keys(index.items).length} Waffen, Messer und Handschuhe, ${index.skins.length} Skins, ${agents.length} Agenten, ${failures.length} Fehler`)
console.log(`${changes().length} Dateien neu gelesen, ${rewritten} Beschreibungen geändert, ${((Date.now() - started) / 1000).toFixed(0)} s`)
