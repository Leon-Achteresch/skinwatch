const SLOW_MS = 21
const SMOOTH_MS = 17.6
const PAUSE_MS = 150
const FRAMES = 50
const OUTLIERS = 6
const GAIN = 0.93
const MISSES = 2
const PATIENCE = 6
const RETRY = { first: 60, most: 480 } as const
const LEVELS = [
  { share: 1, hasExtras: true }, { share: 0.85, hasExtras: true }, { share: 0.72, hasExtras: true },
  { share: 0.72, hasExtras: false }, { share: 0.58, hasExtras: false }, { share: 0.46, hasExtras: false },
] as const

export class Pace {
  level = 0
  private gaps: number[] = []
  private best = { level: 0, mean: Infinity }
  private misses = 0
  private wait = 0
  private pause: number = RETRY.first
  private calm = 0
  private patience = PATIENCE
  private isTrying = false

  constructor(private readonly apply: () => void) {}

  get look() {
    return LEVELS[this.level]!
  }

  private go(level: number) {
    if (level === this.level) return
    this.level = level
    this.apply()
  }

  note(ms: number) {
    if (ms > PAUSE_MS) return
    this.gaps.push(ms)
    if (this.gaps.length < FRAMES) return
    const usual = this.gaps.sort((a, b) => a - b).slice(0, FRAMES - OUTLIERS)
    const mean = usual.reduce((sum, gap) => sum + gap, 0) / usual.length
    this.gaps = []
    this.wait = Math.max(0, this.wait - 1)
    if (this.isTrying && mean >= SMOOTH_MS) this.takeBack()
    else if (mean < SLOW_MS) this.rest(mean < SMOOTH_MS)
    else this.strain(mean)
  }

  private restart(mean = Infinity) {
    this.best = { level: this.level, mean }
    this.misses = 0
  }

  private takeBack() {
    this.isTrying = false
    this.calm = 0
    this.patience *= 2
    this.go(this.level + 1)
    this.restart()
  }

  private rest(isSmooth: boolean) {
    this.restart()
    this.calm = isSmooth ? this.calm + 1 : 0
    if (this.calm >= PATIENCE) this.isTrying = false
    if (this.calm < this.patience) return
    this.calm = 0
    this.isTrying = this.level > 0
    if (this.isTrying) this.go(this.level - 1)
  }

  private strain(mean: number) {
    this.calm = 0
    if (this.wait) return
    if (mean < this.best.mean * GAIN) this.restart(mean)
    else if (++this.misses === MISSES) return this.giveUp()
    if (this.level === LEVELS.length - 1) return this.giveUp()
    this.go(this.level + 1)
  }

  private giveUp() {
    this.go(this.best.level)
    this.restart()
    this.wait = this.pause
    this.pause = Math.min(RETRY.most, this.pause * 2)
  }
}
