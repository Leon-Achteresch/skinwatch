import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { SHADERS_VPK, runTool } from './lib/extract.mjs'
import { EXTRACTED, VIEWER_DATA } from './lib/paths.mjs'

const SHADERS = [
  {
    shader: 'csgo_customweapon', name: 'customweapon', prefix: 'cw',
    inputs: { 0: 'vec4', 1: 'vec4', 2: 'vec4', 3: 'vec2' },
  },
  {
    shader: 'csgo_customglove', name: 'customglove', prefix: 'cg',
    inputs: { 0: 'vec4', 1: 'vec4', 2: 'vec4', 3: 'vec4', 4: 'vec4', 5: 'vec3', 6: 'vec4' },
  },
]

const MAX_TEXTURES = 16

const PAIRS = { g_tPaintMetalnessRoughness: ['g_tPaintMetalness', 'g_tPaintRoughness'] }

const raw = path.join(EXTRACTED, 'shaders-raw')
const out = path.join(VIEWER_DATA, 'shaders')
mkdirSync(out, { recursive: true })

for (const def of SHADERS) {
  runTool(['shader', '--vpk', SHADERS_VPK, '--shader', def.shader, '--out', raw])
  const readRaw = (file) => readFileSync(path.join(raw, def.shader, file), 'utf8')
  const table = JSON.parse(readRaw('table.json'))
  const combos = Object.entries(JSON.parse(readRaw('combos.json')))
  const layered = new Set()
  const skipped = []
  for (const [id, values] of combos) {
    try {
      const { glsl, ...info } = convert(readRaw(`ps_${id}.glsl`), def, `${def.shader} combo ${id}`)
      info.sets.forEach((set) => layered.add(set))
      writeFileSync(path.join(out, `${def.prefix}_${id}.frag.glsl`), `// combo ${JSON.stringify({ values, ...info })}\n${glsl}`)
    } catch (error) {
      skipped.push(error.message)
    }
  }
  writeFileSync(path.join(out, `${def.name}.json`), JSON.stringify({
    shader: def.shader,
    features: table.features.map(({ name }) => name),
    static: table.static.map(({ name }) => name),
    ps: shaderVars(table.ps),
    vs: shaderVars(table.vs),
    ...(layered.size && { sets: [...layered] }),
  }))
  console.log(`${def.shader}: ${combos.length - skipped.length} von ${combos.length} Varianten`)
  if (skipped.length) console.warn(skipped.slice(0, 5).join('\n'))
}

function shaderVars(vars) {
  const o = {}
  for (const [name, v] of Object.entries(vars ?? {})) {
    const entry = { default: v.default, elements: v.elements }
    if (/^(int|bool)/.test(v.type)) entry.int = true
    if (v.expr) entry.expr = v.expr
    if ('srgb' in v) entry.srgb = v.srgb
    if (v.defaultTexture) entry.defaultTexture = v.defaultTexture
    o[name] = entry
  }
  return o
}

function convert(src, def, label) {
  let s = src.replace(/\r\n/g, '\n')
  s = s.replace(/^\/\/.*\n/gm, '')
  s = s.replace(/^#version.*\n/m, '')
  s = s.replace(/^#extension.*\n/gm, '')
  s = s.replace(/#if defined\(GL_EXT_control_flow_attributes\)\n[\s\S]*?#endif\n/g, '')
  s = s.replace(/\bSPIRV_CROSS_(BRANCH|FLATTEN|LOOP|UNROLL)\b\s*/g, '')
  s = s.replace(/\bdFdxFine\b/g, 'dFdx').replace(/\bdFdyFine\b/g, 'dFdy').replace(/\bfwidthFine\b/g, 'fwidth')
  s = s.replace(/\bdFdxCoarse\b/g, 'dFdx').replace(/\bdFdyCoarse\b/g, 'dFdy')

  const uniforms = []
  const block = /^layout\([^)]*\) uniform (_\d+) (\w+);\n/m.exec(s)
  if (block) {
    const [whole, structName, instance] = block
    const struct = new RegExp(`^struct ${structName}\\n\\{\\n([\\s\\S]*?)\\n\\};\\n`, 'm').exec(s)
    if (!struct) throw new Error(`${label}: uniform block struct ${structName} not found`)
    for (const line of struct[1].split('\n')) {
      const m = /^\s+(?:layout\([^)]*\)\s+)?(\w+) (\w+)(\[\d+\])?;$/.exec(line)
      if (!m) throw new Error(`${label}: can't read uniform block member: ${line.trim()}`)
      if (m[3]) throw new Error(`${label}: array uniform ${m[2]} is not supported`)
      uniforms.push([m[2], m[1]])
    }
    s = s.replace(struct[0], '').replace(whole, '')
    s = s.replace(new RegExp(`\\b${instance}\\.`, 'g'), '')
  }
  if (/^\s*layout\([^)]*\) uniform _\d+ /m.test(s) || /\bbuffer\b/.test(s)) throw new Error(`${label}: a second uniform or storage block`)

  const textures = [...s.matchAll(/^layout\([^)]*\) uniform texture2D (\w+);\n/gm)].map((m) => m[1])
  if (/uniform texture(?!2D\b)\w+ /.test(s)) throw new Error(`${label}: a texture type other than texture2D`)
  const sets = textures.length > MAX_TEXTURES ? layerFamilies(textures) : []
  const layerOf = new Map(sets.flatMap((f) => [1, 2, 3, 4].map((i) => [f + i, [f, i - 1]])))
  let packs = null
  const unpacked = () => textures.filter((t) => !layerOf.has(t)).length + sets.length + Object.keys(packs ?? {}).length
  for (const [name, pair] of Object.entries(PAIRS)) {
    if (unpacked() <= MAX_TEXTURES || !pair.every((t) => textures.includes(t) && !layerOf.has(t))) continue
    packs = { ...packs, [name]: pair }
    pair.forEach((t, i) => layerOf.set(t, [name, i]))
  }
  s = s.replace(/^layout\([^)]*\) uniform sampler \w+;\n/gm, '')
  s = s.replace(/^layout\([^)]*\) uniform texture2D (\w+);\n/gm, (_, name) => (layerOf.has(name) ? '' : `uniform highp sampler2D ${name};\n`))
  s = rewriteSamplers(s, layerOf, label)
  const remaining = textures.filter((t) => !layerOf.has(t))
  const arrays = [...sets, ...Object.keys(packs ?? {})]
  if (remaining.length + arrays.length > MAX_TEXTURES) throw new Error(`${label}: ${remaining.length + arrays.length} textures after packing`)

  const inputs = {}
  s = s.replace(/^layout\(location = (\d+)\) in (\w+) (\w+);\n/gm, (_, loc, type, name) => {
    const want = def.inputs[loc]
    if (!want) throw new Error(`${label}: the viewer's vertex shader has no output at location ${loc}`)
    if (want !== type) throw new Error(`${label}: input ${loc} is ${type}, the viewer's vertex shader writes ${want}`)
    const renamed = `vIn${loc}`
    inputs[loc] = renamed
    return `in ${type} ${renamed};\n`
  })
  for (const [loc, name] of Object.entries(inputs)) s = s.replace(new RegExp(`\\binput_${loc}\\b`, 'g'), name)
  if (/^layout\(location = [1-9]\d*\) out /m.test(s)) throw new Error(`${label}: more than one output`)

  s = flattenArrays(s, label)

  const head = [
    'precision highp float;',
    'precision highp int;',
    'precision highp sampler2D;',
    ...(arrays.length ? ['precision highp sampler2DArray;'] : []),
    ...uniforms.map(([name, type]) => `uniform ${type} ${name};`),
    ...arrays.map((f) => `uniform highp sampler2DArray ${f};`),
    ...['float', 'vec2', 'vec3', 'vec4'].map((t) => `${t} saturate(${t} x) { return clamp(x, 0.0, 1.0); }`),
  ].join('\n')
  const glsl = `${head}\n${s.replace(/^\n+/, '')}`.replace(/\n{3,}/g, '\n\n')
  for (const bad of ['texture2D ', 'sampler2D(', '_Globals_', '#extension', 'Fine(']) {
    if (glsl.includes(bad)) throw new Error(`${label}: "${bad}" left after conversion`)
  }
  return { glsl, uniforms, textures: [...remaining, ...arrays], inputs, sets, ...(packs && { packs }) }
}

function flattenArrays(s, label) {
  for (const m of [...s.matchAll(/\b(\w+) (\w+)\[(\d+)\]\[(\d+)\];/g)]) {
    const [whole, type, name, rows, cols] = m
    const declaration = `${type} ${name}[${rows * cols}];`
    s = s.replace(whole, '@@DECLARATION@@')
    let out = ''
    let i = 0
    const re = new RegExp(`\\b${name}\\[`, 'g')
    let use
    while ((use = re.exec(s))) {
      const index = (from) => {
        let depth = 0, j = from
        for (; j < s.length; j++) {
          if (s[j] === '[') depth++
          else if (s[j] === ']') { if (depth === 0) break; depth-- }
        }
        return [s.slice(from, j), j + 1]
      }
      const [a, afterA] = index(use.index + name.length + 1)
      if (s[afterA] !== '[') throw new Error(`${label}: ${name} indexed once`)
      const [b, afterB] = index(afterA + 1)
      out += s.slice(i, use.index) + `${name}[(${a}) * ${cols} + (${b})]`
      i = afterB
      re.lastIndex = afterB
    }
    s = (out + s.slice(i)).replace('@@DECLARATION@@', declaration)
  }
  if (/\b\w+ \w+\[\d+\]\[\d+\]/.test(s)) throw new Error(`${label}: an array of arrays left`)
  return s
}

function layerFamilies(names) {
  const set = new Set(names)
  const families = new Set()
  for (const n of names) {
    const m = /^(\w+?)([1-4])$/.exec(n)
    if (m && [1, 2, 3, 4].every((i) => set.has(m[1] + i))) families.add(m[1])
  }
  return [...families]
}

function rewriteSamplers(s, layerOf, label) {
  let out = ''
  let i = 0
  const re = /sampler2D\((\w+), \w+\)/g
  let m
  while ((m = re.exec(s))) {
    const [whole, tex] = m
    if (!layerOf.has(tex)) {
      out += s.slice(i, m.index) + tex
      i = m.index + whole.length
      continue
    }
    const before = s.slice(i, m.index)
    const call = /(\w+)\(\s*$/.exec(before)
    if (!call || !/^(texture|textureLod|textureGrad|textureSize|texelFetch)$/.test(call[1])) {
      throw new Error(`${label}: packed texture ${tex} used outside a texture call (${call?.[1] ?? '?'})`)
    }
    const [family, layer] = layerOf.get(tex)
    let j = m.index + whole.length
    if (call[1] === 'textureSize') {
      out += before + family
      i = j
      continue
    }
    if (s[j] !== ',') throw new Error(`${label}: unexpected text after ${whole}`)
    j++
    const start = j
    let depth = 0
    for (; j < s.length; j++) {
      const c = s[j]
      if (c === '(') depth++
      else if (c === ')') { if (depth === 0) break; depth-- }
      else if (c === ',' && depth === 0) break
    }
    const coord = s.slice(start, j).trim()
    const layered = call[1] === 'texelFetch' ? `ivec3(${coord}, ${layer})` : `vec3(${coord}, ${layer}.0)`
    out += before + family + ', ' + layered
    i = j
    re.lastIndex = j
  }
  return out + s.slice(i)
}
