const touch = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches

export const COMPOSITE_SIZE = touch ? 2048 : 4096
export const GLOVE_SIZE = touch ? 1024 : 2048
export const MAX_PIXEL_RATIO = 3
