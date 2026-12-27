const SKIN: Record<string, string> = {
  b0c3d9: 'Consumer Grade',
  '5e98d9': 'Industrial Grade',
  '4b69ff': 'Mil-Spec',
  '8847ff': 'Restricted',
  d32ce6: 'Classified',
  eb4b4b: 'Covert',
  e4ae39: 'Contraband',
}

const COLLECTIBLE: Record<string, string> = {
  b0c3d9: 'Base Grade',
  '4b69ff': 'High Grade',
  '8847ff': 'Remarkable',
  d32ce6: 'Exotic',
  eb4b4b: 'Extraordinary',
  e4ae39: 'Contraband',
}

export function rarityName({ name, rarityColor }: { name: string; rarityColor: string | null }): string | null {
  const color = rarityColor?.replace('#', '').toLowerCase()
  if (!color) return null
  if (/^★.*(Gloves|Wraps)/.test(name)) return COLLECTIBLE[color] ?? null
  if (/^★|\((Factory New|Minimal Wear|Field-Tested|Well-Worn|Battle-Scarred)\)$/.test(name)) return SKIN[color] ?? null
  if (/^(Sealed Graffiti|Sticker|Patch|Charm) \||Case$/.test(name)) return COLLECTIBLE[color] ?? null
  return null
}
