/**
 * Палитры канвасов: тёмная и светлая темы.
 *
 * Роли цвета (DESIGN.md): покой сцены и приборы — акцент; Identичность узла —
 * его оттенок из данных; выбор — исключение на сцене (оттенок узла + свечение).
 * Светлая тема затемняет чернила данных (inkDarken) и превращает свечение
 * в тёмную тень; середина связи остаётся видимой (linkMidAlpha).
 */
import { rgba, darken } from './color';
import type { AccentConfig } from '../engine/types';

export interface Palette {
  light: boolean;
  bg: string;
  bgGlow: string;
  grid: string;
  restParticle: string;
  restAlpha: number;
  linkEndAlpha: number;
  linkMidAlpha: number;
  linkWidth: number;
  wave: string;
  cursorRing: string;
  selectedGlow: boolean;
  shadowFor: (hex: string) => string;
  scopeGrid: string;
  scopeBg: string;
  scopeCh1: string;
  scopeCh2: string;
  eqTrack: string;
  locusRing: string;
  dimLinkAlpha: number;
}

export function makePalette(theme: 'dark' | 'light', accentHex: string, cfg: AccentConfig): Palette {
  if (theme === 'light') {
    const lt = cfg.lightTheme;
    const ink = darken(accentHex, lt.inkDarken);
    return {
      light: true,
      bg: lt.bg,
      bgGlow: rgba(accentHex, 0.07),
      grid: `rgba(70,90,110,${lt.gridAlpha})`,
      restParticle: ink,
      restAlpha: lt.restAlpha,
      linkEndAlpha: 0.88,
      linkMidAlpha: lt.linkMidAlpha,
      linkWidth: 1.05,
      wave: darken(accentHex, 0.55),
      cursorRing: darken(accentHex, 0.6),
      selectedGlow: false,
      shadowFor: (hex: string) => darken(hex, 0.62),
      scopeGrid: 'rgba(51,65,85,0.42)',
      scopeBg: lt.bg,
      scopeCh1: darken('#00f0ff', 0.62),
      scopeCh2: darken('#ff5ca8', 0.6),
      eqTrack: 'rgba(51,65,85,0.3)',
      locusRing: 'rgba(30,41,59,0.62)',
      dimLinkAlpha: 0.3,
    };
  }
  return {
    light: false,
    bg: '#07090e',
    bgGlow: rgba(accentHex, 0.10),
    grid: 'rgba(140,160,180,0.16)',
    restParticle: accentHex,
    restAlpha: 1,
    linkEndAlpha: 0.62,
    linkMidAlpha: 0.10,
    linkWidth: 0.8,
    wave: accentHex,
    cursorRing: accentHex,
    selectedGlow: true,
    shadowFor: (hex: string) => hex,
    scopeGrid: 'rgba(140,160,180,0.16)',
    scopeBg: '#07090e',
    scopeCh1: '#00f0ff',
    scopeCh2: '#ff5ca8',
    eqTrack: 'rgba(140,160,180,0.14)',
    locusRing: 'rgba(140,160,180,0.32)',
    dimLinkAlpha: 0.35,
  };
}

/** Цвет группы эквалайзера: акцент, выбранный — ярче. */
export function eqColor(pal: Palette, selected: boolean, accentHex: string): string {
  if (selected) return pal.light ? darken(accentHex, 0.5) : accentHex;
  return pal.light ? darken(accentHex, 0.42) : accentHex;
}
