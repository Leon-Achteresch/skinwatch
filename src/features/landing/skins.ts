import type { CatalogItem } from '@/bindings/CatalogItem'

const RED = '#eb4b4b'
const PINK = '#d32ce6'

const skin = (file: string, name: string, category: string, rarityColor: string) =>
  ({ name, imageUrl: `/landing/${file}.webp`, category, rarityColor }) satisfies CatalogItem

export const KARAMBIT = skin('karambit', '★ Karambit | Doppler Phase 2 (Factory New)', 'Messer', RED)
export const ASIIMOV = skin('asiimov', 'AWP | Asiimov (Field-Tested)', 'Sniper', RED)
export const NEO_NOIR = skin('neonoir', 'AWP | Neo-Noir (Factory New)', 'Sniper', RED)
export const PRINTSTREAM = skin('printstream', 'M4A1-S | Printstream (Minimal Wear)', 'Rifle', RED)
export const GLOVES = skin('vice', '★ Sport Gloves | Vice (Field-Tested)', 'Handschuhe', RED)
export const BLAZE = skin('blaze', 'Desert Eagle | Blaze (Factory New)', 'Pistole', PINK)
export const REDLINE = skin('redline', 'AK-47 | Redline (Field-Tested)', 'Rifle', PINK)
