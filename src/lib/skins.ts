import type { SkinVariant } from '@/bindings/SkinVariant'

export const WEARS = [
  { name: 'Factory New', short: 'FN', german: 'Fabrikneu', from: 0, to: 0.07 },
  { name: 'Minimal Wear', short: 'MW', german: 'Minimale Gebrauchsspuren', from: 0.07, to: 0.15 },
  { name: 'Field-Tested', short: 'FT', german: 'Einsatzerprobt', from: 0.15, to: 0.38 },
  { name: 'Well-Worn', short: 'WW', german: 'Abgenutzt', from: 0.38, to: 0.45 },
  { name: 'Battle-Scarred', short: 'BS', german: 'Kampfspuren', from: 0.45, to: 1 },
] as const

export type Wear = (typeof WEARS)[number]
export type VariantKey = Pick<SkinVariant, 'edition' | 'phase' | 'wear'>

export const EDITIONS = [
  { value: 'normal', label: 'Normal' },
  { value: 'statTrak', label: 'StatTrak™' },
  { value: 'souvenir', label: 'Souvenir' },
] as const

const PHASE = / (Phase [1-4]|Ruby|Sapphire|Black Pearl|Emerald)(?= \(|$)/

export const hasPhases = (name: string) => /\| (Gamma )?Doppler/.test(name)
export const withoutPhase = (name: string) => (hasPhases(name) ? name.replace(PHASE, '') : name)

export const viewerUrl = (inspectUrl: string) => `https://skinport.com/3d?link=${encodeURIComponent(inspectUrl)}`

export const wearNamed = (name: string | null) => WEARS.find((wear) => wear.name === name)

const wearIndex = (name: string | null) => WEARS.findIndex((wear) => wear.name === name)

export function pickVariant(variants: SkinVariant[], current: VariantKey, change: Partial<VariantKey>): SkinVariant | undefined {
  const wanted = { ...current, ...change }
  const fixed = Object.keys(change) as (keyof VariantKey)[]
  const distance = (variant: SkinVariant) =>
    Number(variant.edition !== wanted.edition) * 100 +
    Number(variant.phase !== wanted.phase) * 10 +
    Math.abs(wearIndex(variant.wear) - wearIndex(wanted.wear))
  return variants
    .filter((variant) => fixed.every((key) => variant[key] === wanted[key]))
    .sort((a, b) => distance(a) - distance(b))[0]
}

export function possibleFloats(wear: Wear, limits: { minFloat: number; maxFloat: number }) {
  const from = Math.max(wear.from, limits.minFloat)
  const to = Math.min(wear.to, limits.maxFloat)
  return from < to ? { from, to } : null
}
