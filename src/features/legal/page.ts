const PAGES = ['impressum', 'datenschutz'] as const

export const legalPage = (path: string) => PAGES.find((page) => path.replace(/\/$/, '') === `/${page}`)
