// Audio engine: procedural Web Audio. No audio assets are used — everything is
// synthesised from oscillators and gain nodes. Playback only starts after a user
// gesture (autoplay policy). Hover produces a soft blip, click a short pulse.

export interface AudioEngine {
  /** Resume the context; must be called from a user gesture. */
  resume: () => Promise<void>;
  /** Toggle ambient drone on/off. */
  toggleAmbient: () => void;
  /** Play a hover blip. */
  hover: () => void;
  /** Play a click pulse. */
  click: () => void;
  /** Whether the ambient drone is currently running. */
  isAmbientOn: boolean;
}

export function createAudioEngine(): AudioEngine {
  let ctx: AudioContext | null = null;
  let ambientOn = false;
  let masterGain: GainNode | null = null;
  let droneOsc: OscillatorNode | null = null;
  let droneGain: GainNode | null = null;

  function ensureContext(): AudioContext {
    if (ctx) return ctx;
    const Ctor =
      typeof window !== 'undefined'
        ? (window.AudioContext || (window as unknown as { webkitAudioContext: AudioContext }).webkitAudioContext)
        : undefined;
    if (!Ctor) throw new Error('Web Audio is not supported in this browser');
    ctx = new Ctor();
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.18;
    masterGain.connect(ctx.destination);
    return ctx;
  }

  function startAmbient(): void {
    if (!ctx || !masterGain || ambientOn) return;
    droneOsc = ctx.createOscillator();
    droneOsc.type = 'sine';
    droneOsc.frequency.value = 58; // low, calm fundamental
    const osc2 = ctx.createOscillator();
    osc2.type = 'triangle';
    osc2.frequency.value = 87.3; // soft detuned overtone
    droneGain = ctx.createGain();
    droneGain.gain.value = 0.0;
    droneGain.gain.linearRampToValueAtTime(0.5, ctx.currentTime + 2.5);
    droneOsc.connect(droneGain);
    osc2.connect(droneGain);
    droneGain.connect(masterGain);
    droneOsc.start();
    osc2.start();
    ambientOn = true;
  }

  function stopAmbient(): void {
    if (!ctx || !droneGain || !ambientOn) return;
    droneGain.gain.linearRampToValueAtTime(0.0, ctx.currentTime + 1.0);
    setTimeout(() => {
      try {
        droneOsc?.stop();
        droneOsc?.disconnect();
      } catch {
        /* already stopped */
      }
    }, 1100);
    ambientOn = false;
  }

  function tone(frequency: number, duration: number, type: OscillatorNode['type'], peak: number): void {
    if (!ctx || !masterGain) return;
    const osc = ctx.createOscillator();
    osc.type = type;
    osc.frequency.value = frequency;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(peak, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + duration);
    osc.connect(gain);
    gain.connect(masterGain);
    osc.start();
    osc.stop(ctx.currentTime + duration + 0.02);
  }

  return {
    async resume() {
      const c = ensureContext();
      if (c.state === 'suspended') await c.resume();
      startAmbient();
    },
    toggleAmbient() {
      ensureContext();
      if (ambientOn) stopAmbient();
      else startAmbient();
    },
    hover() {
      tone(660 + Math.random() * 220, 0.12, 'sine', 0.25);
    },
    click() {
      tone(180 + Math.random() * 40, 0.22, 'triangle', 0.4);
    },
    get isAmbientOn() {
      return ambientOn;
    },
  };
}
