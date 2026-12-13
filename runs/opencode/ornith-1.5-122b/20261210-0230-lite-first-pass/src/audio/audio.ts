// Процедурный звук (Web Audio): эмбиент + мягкие клики. Запускается ТОЛЬКО по явному клику
// (autoplay policy браузера). Аудиофайлов нет — всё синтезируется на лету.

export class AudioEngine {
  private ctx: AudioContext | null = null
  private master: GainNode | null = null
  private drone: OscillatorNode[] = []
  private droneGain: GainNode | null = null
  private started = false

  /** Включить/выключить эмбиент. Первый вызов требует пользовательского жеста. */
  toggle(on: boolean): boolean {
    if (on) {
      if (!this.ctx) {
        const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
        this.ctx = new AC()
        this.master = this.ctx.createGain()
        this.master.gain.value = 0.0
        this.master.connect(this.ctx.destination)
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume()
      if (!this.started) {
        this.startDrone()
        this.started = true
      }
      if (this.master && this.droneGain) {
        this.master.gain.cancelScheduledValues(this.ctx!.currentTime)
        this.master.gain.setTargetAtTime(0.16, this.ctx!.currentTime, 0.4)
      }
      return true
    }
    if (this.master && this.ctx) {
      this.master.gain.cancelScheduledValues(this.ctx.currentTime)
      this.master.gain.setTargetAtTime(0.0, this.ctx.currentTime, 0.2)
    }
    return false
  }

  get running(): boolean {
    return this.started && this.master !== null && this.master.gain.value > 0.01
  }

  private startDrone(): void {
    if (!this.ctx || !this.master) return
    this.droneGain = this.ctx.createGain()
    this.droneGain.gain.value = 0.6
    this.droneGain.connect(this.master)
    // два мягких дрона в терции + суб-октава — «когерентное поле»
    const notes = [110, 164.81, 55]
    this.drone = notes.map((freq, i) => {
      const osc = this.ctx!.createOscillator()
      osc.type = i === 2 ? 'sine' : 'triangle'
      osc.frequency.value = freq
      const g = this.ctx!.createGain()
      g.gain.value = i === 2 ? 0.5 : 0.34
      osc.connect(g)
      g.connect(this.droneGain!)
      // медленная детюнинг-модуляция — живое «дыхание» поля
      const lfo = this.ctx!.createOscillator()
      lfo.frequency.value = 0.05 + i * 0.02
      const lfoGain = this.ctx!.createGain()
      lfoGain.gain.value = 0.8
      lfo.connect(lfoGain)
      lfoGain.connect(osc.frequency)
      osc.start()
      lfo.start()
      return osc
    })
  }

  /** Мягкий клик-таг на жесте (наведение/нажатие). */
  blip(freq = 660, type: 'up' | 'down' = 'up'): void {
    if (!this.ctx || !this.master || this.master.gain.value < 0.01) return
    const t = this.ctx.currentTime
    const osc = this.ctx.createOscillator()
    osc.type = 'sine'
    osc.frequency.setValueAtTime(freq, t)
    osc.frequency.exponentialRampToValueAtTime(freq * (type === 'up' ? 1.5 : 0.7), t + 0.08)
    const g = this.ctx.createGain()
    g.gain.setValueAtTime(0.0001, t)
    g.gain.exponentialRampToValueAtTime(0.25, t + 0.01)
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18)
    osc.connect(g)
    g.connect(this.master)
    osc.start(t)
    osc.stop(t + 0.2)
  }

  stop(): void {
    if (this.droneGain && this.ctx) this.droneGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.1)
    setTimeout(() => {
      for (const o of this.drone) {
        try { o.stop() } catch { /* уже остановлен */ }
      }
      this.drone = []
    }, 300)
  }
}
