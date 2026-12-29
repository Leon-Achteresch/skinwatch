const SLOW_MS = 21
const PAUSE_MS = 150
const FRAMES = 50
const OUTLIERS = 6
const STEP = 0.8
const LEAST = 0.4
const GAIN = 0.93

export class Pace {
  share = 1
  private gaps: number[] = []
  private before = Infinity
  private isDone = false

  constructor(private readonly apply: () => void) {}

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
    this.isDone = !hasHelped || this.share * STEP < LEAST
    if (this.isDone && hasHelped) return
    this.before = mean
    this.share *= hasHelped ? STEP : 1 / STEP
    this.apply()
  }
}
