import type { CatalogItem } from '@/bindings/CatalogItem'
import type { LoadoutSlot } from '@/bindings/LoadoutSlot'
import type { SlotGroup } from '@/bindings/SlotGroup'
import type { Team } from '@/bindings/Team'
import { splitName } from '@/lib/format'
import { withoutPhase } from '@/lib/skins'

export const TEAMS: { value: Team; label: string }[] = [
  { value: 't', label: 'T-Seite' },
  { value: 'ct', label: 'CT-Seite' },
]

const SHARED_PISTOLS = ['P250', 'Dual Berettas', 'CZ75-Auto', 'R8 Revolver']
const SHARED_MID_TIER = ['MP7', 'UMP-45', 'P90', 'XM1014', 'MP5-SD', 'PP-Bizon', 'Nova', 'M249', 'Negev']

const WEAPONS: Partial<Record<SlotGroup, Record<Team, string[]>>> = {
  zeus: { t: ['Zeus x27'], ct: ['Zeus x27'] },
  startPistol: { t: ['Glock-18'], ct: ['USP-S', 'P2000'] },
  pistol: {
    t: ['Desert Eagle', 'Tec-9', ...SHARED_PISTOLS],
    ct: ['Desert Eagle', 'Five-SeveN', ...SHARED_PISTOLS],
  },
  midTier: {
    t: ['MAC-10', ...SHARED_MID_TIER, 'Sawed-Off'],
    ct: ['MP9', ...SHARED_MID_TIER, 'MAG-7'],
  },
  rifle: {
    t: ['AK-47', 'AWP', 'Galil AR', 'SSG 08', 'SG 553', 'G3SG1'],
    ct: ['M4A1-S', 'M4A4', 'AWP', 'SSG 08', 'FAMAS', 'AUG', 'SCAR-20'],
  },
}

export const SECTIONS: { title: string; places: [SlotGroup, number][] }[] = [
  {
    title: 'Ausrüstung',
    places: [
      ['knife', 1],
      ['gloves', 1],
      ['agent', 1],
      ['zeus', 1],
      ['musicKit', 1],
    ],
  },
  {
    title: 'Pistolen',
    places: [
      ['startPistol', 1],
      ['pistol', 4],
    ],
  },
  { title: 'Mid-Tier', places: [['midTier', 5]] },
  { title: 'Gewehre', places: [['rifle', 5]] },
]

const CATEGORIES: Partial<Record<SlotGroup, string>> = { knife: 'Messer', gloves: 'Handschuhe', agent: 'Agent', musicKit: 'Musik-Kit' }

export const slotName = ({ group, weapon }: Pick<LoadoutSlot, 'group' | 'weapon'>) => weapon ?? CATEGORIES[group] ?? 'Waffe'

export const weaponsFor = (group: SlotGroup, team: Team): string[] => WEAPONS[group]?.[team] ?? []

export const emptySlots = (): LoadoutSlot[] =>
  TEAMS.flatMap(({ value: team }) =>
    SECTIONS.flatMap(({ places }) =>
      places.flatMap(([group, count]) =>
        Array.from({ length: count }, (_, index) => ({ team, group, weapon: weaponsFor(group, team)[index] ?? null, skin: null })),
      ),
    ),
  )

export const otherTeam = (team: Team): Team => (team === 't' ? 'ct' : 't')

export const isShared = ({ group, weapon, team }: LoadoutSlot) =>
  group !== 'agent' && (weapon === null || weaponsFor(group, otherTeam(team)).includes(weapon))

const FACTIONS: Record<Team, string[]> = {
  t: ['The Professionals', 'Sabre', 'Sabre Footsoldier', 'Guerrilla Warfare', 'Elite Crew', 'Phoenix'],
  ct: [
    'FBI', 'FBI HRT', 'FBI SWAT', 'FBI Sniper', 'SWAT', 'SAS', 'NZSAS', 'KSK', 'NSWC SEAL', 'SEAL Frogman',
    'USAF TACP', 'TACP Cavalry', 'Gendarmerie Nationale', 'Brazilian 1st Battalion',
  ],
}

export function skinParts(name: string) {
  const parts = splitName(name.replace('★ ', ''))
  const isAgent = Object.values(FACTIONS).flat().includes(parts.title)
  return isAgent ? { ...parts, title: parts.subtitle ?? parts.title, subtitle: parts.title } : parts
}

export const familyOf = (name: string) =>
  withoutPhase(name)
    .replace(/StatTrak™ |^Souvenir /, '')
    .replace(/ \([^()]+\)$/, '')

export function fitsSlot({ team, group, weapon }: Pick<LoadoutSlot, 'team' | 'group' | 'weapon'>, { name, category }: CatalogItem): boolean {
  if (group === 'agent') return category === 'Agent' && !FACTIONS[otherTeam(team)].includes(name.split(' | ').at(-1)!)
  if (weapon === null) return category === CATEGORIES[group]
  return name.replace(/^(StatTrak™|Souvenir) /, '').startsWith(`${weapon} | `)
}
