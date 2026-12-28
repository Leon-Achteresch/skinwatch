const theme = localStorage.getItem('skinwatch.theme') ?? 'dark'
const light = theme === 'light' || (theme === 'system' && matchMedia('(prefers-color-scheme: light)').matches)
document.documentElement.dataset.theme = light ? 'light' : 'dark'
