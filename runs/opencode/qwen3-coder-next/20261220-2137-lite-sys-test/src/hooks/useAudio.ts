import { useCallback, useRef, useState } from 'react';

/**
 * Procedural Web Audio. Ambient pad (three detuned sines with slow LFO gain)
 * plus soft click bursts on interaction. Audio starts only on an explicit
 * user gesture (autoplay policy) — never on load. No audio files.
 */
export const useAudio = () => {
  const [soundOn, setSoundOn] = useState(false);
  const ctxRef = useRef<AudioContext | null>(null);
  const ambientRef = useRef<{ oscs: OscillatorNode[]; lfos: OscillatorNode[] } | null>(null);

  const ensureCtx = (): AudioContext | null => {
    if (ctxRef.current) return ctxRef.current;
    const Ctx = (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
      || window.AudioContext;
    if (!Ctx) return null;
    ctxRef.current = new Ctx();
    return ctxRef.current;
  };

  const stopAmbient = () => {
    if (!ambientRef.current) return;
    ambientRef.current.oscs.forEach((o) => {
      try { o.stop(); } catch { /* already stopped */ }
    });
    ambientRef.current.lfos.forEach((o) => {
      try { o.stop(); } catch { /* already stopped */ }
    });
    ambientRef.current = null;
  };

  const startAmbient = () => {
    const ctx = ensureCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();
    stopAmbient();
    const master = ctx.createGain();
    master.gain.value = 0.04;
    master.connect(ctx.destination);
    const oscs: OscillatorNode[] = [];
    const lfos: OscillatorNode[] = [];
    [110, 164.81, 220].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = i === 0 ? 0.5 : 0.25;
      const lfo = ctx.createOscillator();
      lfo.type = 'sine';
      lfo.frequency.value = 0.05 + i * 0.03;
      const lfoGain = ctx.createGain();
      lfoGain.gain.value = 0.15;
      lfo.connect(lfoGain).connect(g.gain);
      osc.connect(g).connect(master);
      osc.start();
      lfo.start();
      oscs.push(osc);
      lfos.push(lfo);
    });
    ambientRef.current = { oscs, lfos };
  };

  /** Short soft click — used on interaction feedback. */
  const playClick = useCallback(() => {
    const ctx = ensureCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') ctx.resume();
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    osc.frequency.exponentialRampToValueAtTime(440, ctx.currentTime + 0.08);
    g.gain.setValueAtTime(0.08, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.12);
    osc.connect(g).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.13);
  }, []);

  const toggleSound = useCallback(() => {
    setSoundOn((prev) => {
      const next = !prev;
      if (next) startAmbient();
      else stopAmbient();
      return next;
    });
  }, []);

  return { soundOn, toggleSound, playClick };
};
