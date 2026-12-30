const SLOW_MS = 21
const PAUSE_MS = 150
const FRAMES = 50
const OUTLIERS = 6
const GAIN = 0.93
const LEVELS = [
  { share: 1, hasExtras: true }, { share: 1, hasExtras: false }, { share: 0.8, hasExtras: false },
  { share: 0.64, hasExtras: false }, { share: 0.51, hasExtras: false }, { share: 0.41, hasExtras: false },
] as const

export class Pace {
  level = 0
  private gaps: number[] = []
  private before = Infinity
  private isDone = false

  constructor(private readonly apply: () => void) {}

  get look() {
    return LEVELS[this.level]!
  }

  note(ms: number) {
    if (this.isDone || ms > PAUSE_MS) return
    this.gaps.push(ms)
    if (this.gaps.length < FRAMES) return
    const usual = this.gaps.sort((a, b) => a - b).slice(0, FRAMES - OUTLIERS)
    const mean = usual.reduce((sum, gap) => sum + gap, 0) / usual.length
    this.gaps = []
    if (mean < SLOW_MS) {
      this.before = Infinity
      return
    }
    const hasHelped = mean < this.before * GAIN
    this.isDone = !hasHelped || this.level === LEVELS.length - 1
    if (this.isDone && hasHelped) return
    this.before = mean
    this.level += hasHelped ? 1 : -1
    this.apply()
  }
}
