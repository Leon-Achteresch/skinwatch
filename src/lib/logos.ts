const files = import.meta.glob<string>('../assets/markets/*.png', { eager: true, import: 'default' })
const SHARED: Record<string, string> = { csmoneytrade: 'csmoney', cstradeswap: 'cstrade' }

export const MARKET_LOGOS = Object.values(files)

export const marketLogo = (id: string): string | undefined => files[`../assets/markets/${SHARED[id] ?? id}.png`]
