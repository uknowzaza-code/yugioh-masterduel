/**
 * Yu-Gi-Oh! Master Duel Web — Original Multi-Beat Summon Cinematics Orchestrator
 *
 * Coordinates full-stage canvas rituals (Ritual, Fusion, Synchro, Xyz) with
 * card slam timing, material convergence trails, and spatial Web Audio cues.
 * Non-blocking (pointer-events: none), 60fps, respects prefers-reduced-motion.
 */

import { vfx3d } from './vfx3dCanvas.js';
import { sfx } from './audioEngine.js';

export const SUMMON_CINEMATIC_SPECS = Object.freeze({
  RITUAL: Object.freeze({
    frame: 'RITUAL',
    label: 'RITUAL SUMMON',
    durationMs: 1500,
    anticipationMs: 220,
    stageStartMs: 0,
    burstMs: 600,
    slamDelayMs: 620,
    accent: '#38bdf8',
    secondary: '#60a5fa',
    glow: '#e0f2fe',
    stageEffect: 'ritualAltarStage'
  }),
  FUSION: Object.freeze({
    frame: 'FUSION',
    label: 'FUSION SUMMON',
    durationMs: 1550,
    anticipationMs: 240,
    stageStartMs: 0,
    burstMs: 630,
    slamDelayMs: 650,
    accent: '#e879f9',
    secondary: '#f43f5e',
    glow: '#8b5cf6',
    stageEffect: 'fusionVortexStage'
  }),
  SYNCHRO: Object.freeze({
    frame: 'SYNCHRO',
    label: 'SYNCHRO SUMMON',
    durationMs: 1500,
    anticipationMs: 220,
    stageStartMs: 0,
    burstMs: 600,
    slamDelayMs: 620,
    accent: '#4ade80',
    secondary: '#86efac',
    glow: '#f0fdf4',
    stageEffect: 'synchroHighwayStage'
  }),
  XYZ: Object.freeze({
    frame: 'XYZ',
    label: 'XYZ SUMMON',
    durationMs: 1600,
    anticipationMs: 260,
    stageStartMs: 0,
    burstMs: 660,
    slamDelayMs: 680,
    accent: '#fbbf24',
    secondary: '#6366f1',
    glow: '#a855f7',
    stageEffect: 'xyzOverlayStage'
  }),
  TRIBUTE: Object.freeze({
    frame: 'TRIBUTE',
    label: 'TRIBUTE SUMMON',
    durationMs: 1380,
    anticipationMs: 200,
    stageStartMs: 0,
    burstMs: 540,
    slamDelayMs: 560,
    accent: '#f59e0b',
    secondary: '#facc15',
    glow: '#fef3c7',
    stageEffect: 'tributePillarStage'
  })
});

const STAGE_METHOD_BY_FRAME = Object.freeze({
  RITUAL: 'playRitual3d',
  FUSION: 'playFusion3d',
  SYNCHRO: 'playSynchro3d',
  XYZ: 'playXyz3d',
  TRIBUTE: 'playTribute3d'
});

function prefersReducedMotion() {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Play a full-stage multi-beat summoning cinematic for RITUAL, FUSION, SYNCHRO, or XYZ.
 * Returns null if unknown frame, reduced motion is active, or coordinates are non-finite.
 */
export function playSummonCinematic(frame, options = {}) {
  const normFrame = String(frame || '').trim().toUpperCase();
  const spec = SUMMON_CINEMATIC_SPECS[normFrame];
  if (!spec || prefersReducedMotion()) return null;

  const opts = options && typeof options === 'object' ? options : {};
  const cx = opts.cx !== undefined ? opts.cx : opts.x;
  const cy = opts.cy !== undefined ? opts.cy : opts.y;
  if (!Number.isFinite(cx) || !Number.isFinite(cy)) return null;

  const {
    materialPoints = [],
    cardName = '',
    levelOrRank = 0,
    isBoss = false,
    rect = null,
    onSlam = null
  } = opts;

  const vfxEngine = opts.vfx3d === undefined ? vfx3d : opts.vfx3d;
  const audioEngine = opts.sfx === undefined ? sfx : opts.sfx;
  const method = STAGE_METHOD_BY_FRAME[normFrame];

  if (vfxEngine && typeof vfxEngine[method] === 'function') {
    const stageOpts = {
      stageCinematic: true,
      levelOrRank,
      isBoss: Boolean(isBoss),
      cardName,
      spec
    };
    if (normFrame === 'TRIBUTE') {
      vfxEngine.playTribute3d(materialPoints, cx, cy, spec.accent, stageOpts);
    } else {
      vfxEngine[method](cx, cy, materialPoints, stageOpts);
    }
  }

  audioEngine?.playSummon?.(normFrame, rect ?? cx, Boolean(isBoss));

  let slamTimer = null;
  if (typeof onSlam === 'function') {
    slamTimer = setTimeout(() => {
      slamTimer = null;
      onSlam(spec);
    }, spec.slamDelayMs);
  }

  return {
    spec,
    slamDelayMs: spec.slamDelayMs,
    durationMs: spec.durationMs,
    cancel() {
      if (slamTimer !== null) {
        clearTimeout(slamTimer);
        slamTimer = null;
      }
    }
  };
}
