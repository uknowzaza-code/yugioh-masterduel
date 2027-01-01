/**
 * Yu-Gi-Oh! Master Duel Web - 60fps 3D-Projected Canvas VFX Engine
 *
 * Technical Artist Budgets:
 * - Zero external dependencies (no Three.js CDN risk)
 * - Pre-allocated particle ring buffer (260 PC / 120 Mobile) - zero GC churn
 * - Auto-sleeping requestAnimationFrame loop (0% CPU/GPU when idle)
 * - DPR capped at 2.0 (PC) / 1.75 (Mobile)
 * - Respects prefers-reduced-motion: reduce
 */

const FOV = 520;
const TWO_PI = Math.PI * 2;

function prefersReducedMotion() {
  return typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isMobileViewport() {
  return typeof window !== 'undefined' && window.innerWidth < 768;
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeOutExpo(t) {
  return t >= 1 ? 1 : 1 - Math.pow(2, -10 * t);
}

function project3d(cx, cy, x, y, z) {
  const denom = Math.max(80, FOV + z);
  const scale = FOV / denom;
  return {
    sx: cx + x * scale,
    sy: cy + y * scale,
    scale
  };
}

class Vfx3dCanvasEngine {
  constructor() {
    this.canvas = null;
    this.ctx = null;
    this.width = 0;
    this.height = 0;
    this.dpr = 1;
    this.rafId = null;
    this.lastTs = 0;
    this.resizeBound = false;

    // Pre-allocated particle pool (260 max)
    this.poolSize = 260;
    this.particles = Array.from({ length: this.poolSize }, () => ({
      active: false,
      cx: 0, cy: 0,
      x: 0, y: 0, z: 0,
      vx: 0, vy: 0, vz: 0,
      drag: 0.94,
      gravity: 0,
      size: 3,
      age: 0,
      life: 0.5,
      color: '#38bdf8',
      shape: 'orb', // 'orb' | 'shard' | 'spark'
      rot: 0,
      vrot: 0
    }));
    this.cursor = 0;

    // Active 3D geometric rituals (rings, helices, beams, slashes, arcs)
    this.effects = [];
  }

  _ensureCanvas() {
    if (typeof document === 'undefined' || typeof window === 'undefined') return null;
    if (!this.canvas || !this.canvas.isConnected) {
      let el = document.getElementById('duel-vfx-canvas');
      if (!el) {
        el = document.createElement('canvas');
        el.id = 'duel-vfx-canvas';
        el.className = 'duel-vfx-canvas';
        el.setAttribute('aria-hidden', 'true');
        document.body.appendChild(el);
      }
      this.canvas = el;
      this.ctx = el.getContext('2d', { alpha: true });
      this._resize();
      if (!this.resizeBound) {
        this.resizeBound = true;
        window.addEventListener('resize', () => this._resize(), { passive: true });
      }
    }
    return this.ctx;
  }

  _resize() {
    if (!this.canvas || !this.ctx || typeof window === 'undefined') return;
    const maxDpr = isMobileViewport() ? 1.75 : 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, maxDpr);
    this.width = window.innerWidth || 1280;
    this.height = window.innerHeight || 720;
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.canvas.style.width = `${this.width}px`;
    this.canvas.style.height = `${this.height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  _budgetCount(pcCount) {
    return isMobileViewport() ? Math.max(4, Math.round(pcCount * 0.55)) : pcCount;
  }

  _spawnParticle(opts) {
    const cap = isMobileViewport() ? 120 : this.poolSize;
    const p = this.particles[this.cursor % cap];
    this.cursor = (this.cursor + 1) % cap;
    p.active = true;
    p.cx = opts.cx;
    p.cy = opts.cy;
    p.x = opts.x || 0;
    p.y = opts.y || 0;
    p.z = opts.z || 0;
    p.vx = opts.vx || 0;
    p.vy = opts.vy || 0;
    p.vz = opts.vz || 0;
    p.drag = opts.drag ?? 0.93;
    p.gravity = opts.gravity ?? 0;
    p.size = opts.size ?? 3.2;
    p.age = 0;
    p.life = opts.life ?? 0.52;
    p.color = opts.color || '#38bdf8';
    p.shape = opts.shape || 'orb';
    p.rot = opts.rot || 0;
    p.vrot = opts.vrot || 0;
  }

  _spawnBurst3d(cx, cy, count, color, { speed = 240, size = 3.5, life = 0.52, shape = 'orb', zSpread = 160 } = {}) {
    const n = this._budgetCount(count);
    for (let i = 0; i < n; i++) {
      const theta = Math.random() * TWO_PI;
      const phi = (Math.random() - 0.5) * Math.PI * 0.7;
      const spd = speed * (0.45 + Math.random() * 0.75);
      this._spawnParticle({
        cx, cy,
        x: (Math.random() - 0.5) * 14,
        y: (Math.random() - 0.5) * 14,
        z: (Math.random() - 0.5) * 30,
        vx: Math.cos(theta) * Math.cos(phi) * spd,
        vy: Math.sin(theta) * Math.cos(phi) * spd,
        vz: Math.sin(phi) * zSpread,
        size: size * (0.65 + Math.random() * 0.7),
        life: life * (0.7 + Math.random() * 0.55),
        color,
        shape,
        rot: Math.random() * TWO_PI,
        vrot: (Math.random() - 0.5) * 12
      });
    }
  }

  _spawnMaterialTrails(materialPoints, cx, cy, color) {
    if (!Array.isArray(materialPoints) || !materialPoints.length) return;
    materialPoints.slice(0, 4).forEach((pt, idx) => {
      if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
      this.effects.push({
        type: 'trail',
        x1: pt.x, y1: pt.y,
        x2: cx, y2: cy,
        curve: (idx % 2 === 0 ? 1 : -1) * (36 + idx * 12),
        color,
        age: -idx * 0.035,
        life: 0.34
      });
    });
  }

  _wake() {
    if (this.rafId !== null) return;
    if (!this._ensureCanvas()) return;
    this.lastTs = performance.now();
    this.rafId = requestAnimationFrame((ts) => this._tick(ts));
  }

  _tick(ts) {
    const dt = Math.min(0.05, Math.max(0.001, (ts - this.lastTs) / 1000));
    this.lastTs = ts;

    const ctx = this.ctx;
    if (!ctx) {
      this.rafId = null;
      return;
    }

    ctx.clearRect(0, 0, this.width, this.height);
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    let alive = 0;

    // 1. Update & render 3D geometric rituals
    for (let i = this.effects.length - 1; i >= 0; i--) {
      const fx = this.effects[i];
      fx.age += dt;
      if (fx.age < 0) {
        alive++;
        continue;
      }
      if (fx.age >= fx.life) {
        this.effects.splice(i, 1);
        continue;
      }
      alive++;
      const t = fx.age / fx.life;
      this._renderEffect(ctx, fx, t);
    }

    // 2. Update & render 3D projected particles
    const dragPow = Math.pow(0.93, dt * 60);
    for (let i = 0; i < this.poolSize; i++) {
      const p = this.particles[i];
      if (!p.active) continue;
      p.age += dt;
      if (p.age >= p.life) {
        p.active = false;
        continue;
      }
      alive++;
      p.vx *= dragPow;
      p.vy = p.vy * dragPow + p.gravity * dt;
      p.vz *= dragPow;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.z += p.vz * dt;
      p.rot += p.vrot * dt;

      const t = p.age / p.life;
      const alpha = (1 - t) * (1 - t);
      const proj = project3d(p.cx, p.cy, p.x, p.y, p.z);
      const r = Math.max(0.8, p.size * proj.scale * (1 - t * 0.45));

      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;

      if (p.shape === 'shard') {
        ctx.save();
        ctx.translate(proj.sx, proj.sy);
        ctx.rotate(p.rot);
        ctx.beginPath();
        ctx.moveTo(0, -r * 1.9);
        ctx.lineTo(r * 0.9, 0);
        ctx.lineTo(0, r * 1.6);
        ctx.lineTo(-r * 0.8, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      } else if (p.shape === 'spark') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1, r * 0.55);
        ctx.beginPath();
        ctx.moveTo(proj.sx, proj.sy);
        ctx.lineTo(proj.sx - p.vx * 0.025, proj.sy - p.vy * 0.025);
        ctx.stroke();
      } else {
        ctx.beginPath();
        ctx.arc(proj.sx, proj.sy, r, 0, TWO_PI);
        ctx.fill();
      }
    }

    ctx.restore();

    if (alive > 0) {
      this.rafId = requestAnimationFrame((nextTs) => this._tick(nextTs));
    } else {
      ctx.clearRect(0, 0, this.width, this.height);
      this.rafId = null;
    }
  }

  _drawTilted3dRing(ctx, cx, cy, radius, tiltX, rotZ, zOffset, color, lineWidth, alpha, dash = null) {
    const segs = 36;
    const cosTilt = Math.cos(tiltX);
    const sinTilt = Math.sin(tiltX);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i <= segs; i++) {
      const a = (i / segs) * TWO_PI + rotZ;
      const rx = Math.cos(a) * radius;
      const ry = Math.sin(a) * radius;
      const y3 = ry * cosTilt;
      const z3 = ry * sinTilt + zOffset;
      const pt = project3d(cx, cy, rx, y3, z3);
      if (i === 0) ctx.moveTo(pt.sx, pt.sy);
      else ctx.lineTo(pt.sx, pt.sy);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawTilted3dPolygon(ctx, cx, cy, radius, sides, tiltX, rotZ, color, lineWidth, alpha, dash = null) {
    const cosTilt = Math.cos(tiltX);
    const sinTilt = Math.sin(tiltX);
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(0.5, lineWidth);
    if (dash) ctx.setLineDash(dash);
    ctx.beginPath();
    for (let i = 0; i <= sides; i++) {
      const a = (i / sides) * TWO_PI + rotZ;
      const rx = Math.cos(a) * radius;
      const ry = Math.sin(a) * radius;
      const pt = project3d(cx, cy, rx, ry * cosTilt, ry * sinTilt);
      if (i === 0) ctx.moveTo(pt.sx, pt.sy);
      else ctx.lineTo(pt.sx, pt.sy);
    }
    ctx.stroke();
    ctx.restore();
  }

  _drawStageVignette(ctx, vw, vh, cx, cy, edgeColor, alpha) {
    if (alpha <= 0.005) return;
    const maxR = Math.max(vw, vh) * 0.72;
    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = Math.max(0, Math.min(0.55, alpha));
    const grad = ctx.createRadialGradient(cx, cy, Math.max(24, maxR * 0.14), cx, cy, maxR);
    grad.addColorStop(0, 'rgba(0, 0, 0, 0)');
    grad.addColorStop(1, edgeColor);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, vw, vh);
    ctx.restore();
  }

  _drawSpiralArm(ctx, cx, cy, maxR, startAngle, turns, dir, color, lineWidth, alpha, steps = 26) {
    if (alpha <= 0.005) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, alpha));
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(0.6, lineWidth);
    ctx.beginPath();
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const r = Math.max(4, maxR * (1 - u * 0.9));
      const a = startAngle + dir * u * TWO_PI * turns;
      const pt = project3d(cx, cy, Math.cos(a) * r, Math.sin(a) * r * 0.62, Math.sin(a) * r * 0.42);
      if (i === 0) ctx.moveTo(pt.sx, pt.sy);
      else ctx.lineTo(pt.sx, pt.sy);
    }
    ctx.stroke();
    ctx.restore();
  }

  _renderStageFlash(ctx, fx, t, vw, vh) {
    const pulse = Math.sin(t * Math.PI);
    const alpha = pulse * (fx.isBoss ? 0.44 : 0.32);
    if (alpha <= 0.005) return;
    const rad = Math.max(120, Math.max(vw, vh) * (0.38 + easeOutExpo(t) * 0.45));
    ctx.save();
    ctx.globalAlpha = alpha;
    const grad = ctx.createRadialGradient(fx.cx, fx.cy, 4, fx.cx, fx.cy, rad);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.24, fx.color);
    grad.addColorStop(0.6, fx.secondary || fx.color);
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, vw, vh);
    ctx.restore();
  }

  _renderRitualAltarStage(ctx, fx, t, vw, vh) {
    const env = t < 0.16 ? t / 0.16 : (t > 0.78 ? (1 - t) / 0.22 : 1);
    const burst = t >= 0.38 ? Math.min(1, (t - 0.38) / 0.62) : 0;
    const stageScale = Math.min(vw, vh);

    // Beat 1: Full-stage cobalt dimensional vignette & rotating 3D sacred octagram altar
    this._drawStageVignette(ctx, vw, vh, fx.cx, fx.cy, 'rgba(8, 28, 72, 0.72)', env * 0.44);
    const altarR = Math.max(70, stageScale * 0.24) * (0.72 + easeOutCubic(Math.min(1, t * 1.4)) * 0.38 + burst * 0.22);
    const rot = t * 2.6;
    this._drawTilted3dRing(ctx, fx.cx, fx.cy, altarR * 1.15, 0.96, rot, 0, '#38bdf8', 2.8, env * 0.85, [12, 6]);
    this._drawTilted3dRing(ctx, fx.cx, fx.cy, altarR * 0.92, 0.96, -rot * 1.3, 0, '#e0f2fe', 1.5, env * 0.68);
    this._drawTilted3dPolygon(ctx, fx.cx, fx.cy, altarR * 0.84, 4, 0.96, rot, '#60a5fa', 2.2, env * 0.86);
    this._drawTilted3dPolygon(ctx, fx.cx, fx.cy, altarR * 0.84, 4, 0.96, rot + Math.PI * 0.25, '#38bdf8', 2.2, env * 0.86);

    // Beat 2: Ascending azure tribute flame pillars spiraling inward toward target
    const pillarCount = isMobileViewport() ? 4 : 6;
    const spiralPhase = Math.min(1, t / 0.68);
    for (let i = 0; i < pillarCount; i++) {
      const a = (i / pillarCount) * TWO_PI + t * 4.4;
      const r = altarR * (1.05 - easeOutCubic(spiralPhase) * 0.88);
      const pt = project3d(fx.cx, fx.cy, Math.cos(a) * r, Math.sin(a) * r * 0.54, Math.sin(a) * r * 0.35);
      const flameH = (42 + 48 * Math.sin(spiralPhase * Math.PI)) * pt.scale;
      const flameAlpha = Math.sin(spiralPhase * Math.PI) * 0.78;
      if (flameAlpha > 0.01) {
        const fg = ctx.createLinearGradient(pt.sx, pt.sy - flameH, pt.sx, pt.sy + 14);
        fg.addColorStop(0, 'rgba(224, 242, 254, 0)');
        fg.addColorStop(0.5, 'rgba(96, 165, 250, 0.85)');
        fg.addColorStop(1, 'rgba(56, 189, 248, 0)');
        ctx.save();
        ctx.globalAlpha = flameAlpha;
        ctx.fillStyle = fg;
        ctx.fillRect(pt.sx - 6, pt.sy - flameH, 12, flameH + 14);
        ctx.restore();
      }
    }

    // Beat 3: Radiant vertical light pillar & crystalline shockwave at burst beat
    if (burst > 0) {
      const beamAlpha = Math.sin(burst * Math.PI) * 0.82;
      const bw = 28 + easeOutExpo(burst) * 56;
      const bg = ctx.createLinearGradient(fx.cx, 0, fx.cx, vh);
      bg.addColorStop(0, 'rgba(56, 189, 248, 0)');
      bg.addColorStop(0.45, 'rgba(96, 165, 250, 0.78)');
      bg.addColorStop(0.55, 'rgba(224, 242, 254, 0.95)');
      bg.addColorStop(1, 'rgba(56, 189, 248, 0)');
      ctx.save();
      ctx.globalAlpha = beamAlpha;
      ctx.fillStyle = bg;
      ctx.fillRect(fx.cx - bw * 0.5, 0, bw, vh);
      ctx.restore();
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, 24 + easeOutExpo(burst) * stageScale * 0.38, 0.92, -burst * 2.4, 0, '#e0f2fe', 3.4 * (1 - burst) + 0.7, (1 - burst) * 0.92);
    }
  }

  _renderFusionVortexStage(ctx, fx, t, vw, vh) {
    const env = t < 0.14 ? t / 0.14 : (t > 0.80 ? (1 - t) / 0.20 : 1);
    const collapseT = Math.min(1, t / 0.56);
    const burst = t >= 0.40 ? Math.min(1, (t - 0.40) / 0.60) : 0;
    const maxR = Math.max(vw, vh) * 0.42 * (1 - easeOutCubic(collapseT) * 0.45);

    // Beat 1: Full-stage magenta/crimson dimensional vortex + counter-rotating spiral arms
    this._drawStageVignette(ctx, vw, vh, fx.cx, fx.cy, 'rgba(52, 8, 56, 0.76)', env * 0.45);
    const armSteps = isMobileViewport() ? 18 : 26;
    this._drawSpiralArm(ctx, fx.cx, fx.cy, maxR, t * 5.2, 1.85, 1, '#f43f5e', 3.6, env * 0.85, armSteps);
    this._drawSpiralArm(ctx, fx.cx, fx.cy, maxR * 0.95, t * 5.2 + Math.PI, 1.85, 1, '#9333ea', 3.4, env * 0.85, armSteps);
    this._drawSpiralArm(ctx, fx.cx, fx.cy, maxR * 0.78, -t * 6.4 + 0.8, 1.4, -1, '#e879f9', 2.4, env * 0.78, armSteps);

    // Beat 2: Orbiting material fusion spirit wisps collapsing into a white-hot singularity
    const wispCount = Math.max(2, Math.min(4, fx.materialCount || 2));
    if (collapseT < 1) {
      const wispR = Math.max(12, Math.min(vw, vh) * 0.22 * (1 - easeOutCubic(collapseT) * 0.86));
      for (let i = 0; i < wispCount; i++) {
        const a = (i / wispCount) * TWO_PI + t * 8.5;
        const pt = project3d(fx.cx, fx.cy, Math.cos(a) * wispR, Math.sin(a) * wispR * 0.58, Math.sin(a) * wispR * 0.4);
        ctx.save();
        ctx.globalAlpha = Math.sin(collapseT * Math.PI) * 0.95;
        ctx.fillStyle = i % 2 === 0 ? '#f43f5e' : '#e879f9';
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(2, 7.5 * pt.scale), 0, TWO_PI);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(1.2, 3.6 * pt.scale), 0, TWO_PI);
        ctx.fill();
        ctx.restore();
      }
    }

    // Beat 3: White-hot singularity eruption & chromatic shockwave
    if (burst > 0) {
      const coreR = Math.max(8, 22 + easeOutExpo(burst) * Math.min(vw, vh) * 0.24);
      const cg = ctx.createRadialGradient(fx.cx, fx.cy, 2, fx.cx, fx.cy, coreR);
      cg.addColorStop(0, '#ffffff');
      cg.addColorStop(0.32, 'rgba(232, 121, 249, 0.88)');
      cg.addColorStop(0.68, 'rgba(244, 63, 94, 0.42)');
      cg.addColorStop(1, 'rgba(139, 92, 246, 0)');
      ctx.save();
      ctx.globalAlpha = (1 - burst) * 0.94;
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.arc(fx.cx, fx.cy, coreR, 0, TWO_PI);
      ctx.fill();
      ctx.restore();

      const shockR = 26 + easeOutExpo(burst) * Math.min(vw, vh) * 0.42;
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, shockR, 0.92, burst * 4, 0, '#e879f9', 3.6 * (1 - burst) + 0.6, (1 - burst) * 0.92);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, shockR * 0.74, 0.78, -burst * 5, 0, '#f43f5e', 2.4 * (1 - burst) + 0.5, (1 - burst) * 0.84);
    }
  }

  _renderSynchroHighwayStage(ctx, fx, t, vw, vh) {
    const env = t < 0.14 ? t / 0.14 : (t > 0.78 ? (1 - t) / 0.22 : 1);
    const alignT = Math.min(1, t / 0.55);
    const burst = t >= 0.38 ? Math.min(1, (t - 0.38) / 0.62) : 0;

    // Beat 1: Full-stage emerald warp speed-lines streaking radially across the stage
    const rayCount = isMobileViewport() ? 10 : 16;
    const maxRay = Math.max(vw, vh) * 0.68;
    ctx.save();
    ctx.globalAlpha = env * 0.64;
    ctx.lineCap = 'round';
    for (let i = 0; i < rayCount; i++) {
      const a = (i / rayCount) * TWO_PI + 0.17;
      const r0 = maxRay * ((t * 1.9 + i * 0.13) % 1);
      const r1 = r0 + 54 + (i % 3) * 26;
      ctx.strokeStyle = i % 2 === 0 ? '#4ade80' : '#86efac';
      ctx.lineWidth = i % 3 === 0 ? 2.4 : 1.4;
      ctx.beginPath();
      ctx.moveTo(fx.cx + Math.cos(a) * r0, fx.cy + Math.sin(a) * r0);
      ctx.lineTo(fx.cx + Math.cos(a) * r1, fx.cy + Math.sin(a) * r1);
      ctx.stroke();
    }
    ctx.restore();

    // 3D perspective concentric emerald Tuner level-rings expanding and aligning horizontally
    const ringCount = Math.min(5, Math.max(3, Math.floor((fx.levelOrRank || 6) / 2)));
    for (let rIdx = 0; rIdx < ringCount; rIdx++) {
      const spreadX = (rIdx - (ringCount - 1) * 0.5) * (1 - easeOutCubic(alignT)) * 84;
      const yOff = -48 + rIdx * 24 + easeOutCubic(alignT) * 24;
      const rad = 42 + rIdx * 13 + burst * 48;
      this._drawTilted3dRing(
        ctx, fx.cx + spreadX, fx.cy + yOff, rad, 1.08,
        t * 5.2 * (rIdx % 2 === 0 ? 1 : -1), 0,
        rIdx === 1 ? '#f0fdf4' : '#4ade80',
        2.8 * env + 0.5, env * (1 - burst * 0.45) * 0.9
      );
    }

    // Beat 2: Emerald-white light highway + descending star-beacons into target
    const hwAlpha = Math.sin(Math.min(1, t / 0.85) * Math.PI) * 0.78;
    const hwWidth = 34 + burst * 52;
    const hwGrad = ctx.createLinearGradient(fx.cx, 0, fx.cx, vh);
    hwGrad.addColorStop(0, 'rgba(74, 222, 128, 0)');
    hwGrad.addColorStop(0.42, 'rgba(134, 239, 172, 0.74)');
    hwGrad.addColorStop(0.55, 'rgba(240, 253, 244, 0.95)');
    hwGrad.addColorStop(1, 'rgba(74, 222, 128, 0)');
    ctx.save();
    ctx.globalAlpha = hwAlpha;
    ctx.fillStyle = hwGrad;
    ctx.fillRect(fx.cx - hwWidth * 0.5, 0, hwWidth, vh);
    ctx.restore();

    const starCount = Math.min(4, Math.max(2, fx.materialCount || 2));
    if (alignT < 1) {
      for (let s = 0; s < starCount; s++) {
        const sy = (fx.cy - vh * 0.34) + easeOutCubic(alignT) * (vh * 0.34) - s * 22 * (1 - alignT);
        ctx.save();
        ctx.globalAlpha = Math.sin(alignT * Math.PI) * 0.95;
        ctx.fillStyle = '#fde047';
        ctx.beginPath();
        ctx.arc(fx.cx, sy, 5.2, 0, TWO_PI);
        ctx.fill();
        ctx.restore();
      }
    }

    // Beat 3: Supersonic emerald-white burst shockwave
    if (burst > 0) {
      const shockR = 26 + easeOutExpo(burst) * Math.min(vw, vh) * 0.42;
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, shockR, 0.96, burst * 3.8, 0, '#f0fdf4', 3.4 * (1 - burst) + 0.6, (1 - burst) * 0.92);
    }
  }

  _renderXyzOverlayStage(ctx, fx, t, vw, vh) {
    const env = t < 0.15 ? t / 0.15 : (t > 0.80 ? (1 - t) / 0.20 : 1);
    const pullT = Math.min(1, t / 0.56);
    const burst = t >= 0.42 ? Math.min(1, (t - 0.42) / 0.58) : 0;
    const stageScale = Math.min(vw, vh);

    // Beat 1: Deep cosmic nebula vignette + dark-matter Overlay Network spiral vortex
    this._drawStageVignette(ctx, vw, vh, fx.cx, fx.cy, 'rgba(10, 6, 30, 0.84)', env * 0.48);
    const maxR = Math.max(vw, vh) * 0.45 * (1 - easeOutCubic(pullT) * 0.42);
    const armSteps = isMobileViewport() ? 18 : 26;
    this._drawSpiralArm(ctx, fx.cx, fx.cy, maxR, -t * 5.8, 2.0, -1, '#6366f1', 3.4, env * 0.86, armSteps);
    this._drawSpiralArm(ctx, fx.cx, fx.cy, maxR * 0.86, -t * 5.8 + Math.PI, 1.9, -1, '#a855f7', 2.8, env * 0.84, armSteps);

    // Beat 2: Golden material streaks curving in orbital arcs into the black-hole core
    const matCount = Math.max(2, Math.min(4, fx.materialCount || 2));
    if (pullT < 1) {
      const orbitR = Math.max(10, stageScale * 0.25 * (1 - easeOutCubic(pullT) * 0.88));
      for (let i = 0; i < matCount; i++) {
        const a = (i / matCount) * TWO_PI - t * 9.5;
        const pt = project3d(fx.cx, fx.cy, Math.cos(a) * orbitR, Math.sin(a) * orbitR * 0.56, Math.sin(a) * orbitR * 0.38);
        ctx.save();
        ctx.globalAlpha = Math.sin(pullT * Math.PI) * 0.95;
        ctx.fillStyle = '#fbbf24';
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(2, 6.8 * pt.scale), 0, TWO_PI);
        ctx.fill();
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(1.2, 3.2 * pt.scale), 0, TWO_PI);
        ctx.fill();
        ctx.restore();
      }
    }

    // Beat 3: Golden supernova shockwave + spinning Xyz overlay halo lock-in
    if (burst > 0) {
      const novaR = Math.max(10, 20 + easeOutExpo(burst) * stageScale * 0.26);
      const ng = ctx.createRadialGradient(fx.cx, fx.cy, 2, fx.cx, fx.cy, novaR);
      ng.addColorStop(0, '#ffffff');
      ng.addColorStop(0.32, 'rgba(251, 191, 36, 0.9)');
      ng.addColorStop(0.7, 'rgba(168, 85, 247, 0.35)');
      ng.addColorStop(1, 'rgba(99, 102, 241, 0)');
      ctx.save();
      ctx.globalAlpha = (1 - burst) * 0.94;
      ctx.fillStyle = ng;
      ctx.beginPath();
      ctx.arc(fx.cx, fx.cy, novaR, 0, TWO_PI);
      ctx.fill();
      ctx.restore();

      const haloR = 30 + easeOutExpo(burst) * stageScale * 0.40;
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, haloR, 0.98, -burst * 6.5, 0, '#fbbf24', 3.6 * (1 - burst) + 0.8, (1 - burst) * 0.95, [14, 7]);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, haloR * 0.68, 0.76, burst * 8.2, 0, '#a855f7', 2.4 * (1 - burst) + 0.5, (1 - burst) * 0.86);
    }
  }

  _renderTributePillarStage(ctx, fx, t, vw, vh) {
    const env = t < 0.15 ? t / 0.15 : (t > 0.78 ? (1 - t) / 0.22 : 1);
    const sacrificeT = Math.min(1, t / 0.56);
    const burst = t >= 0.36 ? Math.min(1, (t - 0.36) / 0.64) : 0;
    const stageScale = Math.min(vw, vh);

    // Beat 1: Warm amber-gold stage vignette + ascending golden sacrifice columns at tributed origin points
    this._drawStageVignette(ctx, vw, vh, fx.cx, fx.cy, 'rgba(66, 32, 6, 0.72)', env * 0.42);
    const rawPts = Array.isArray(fx.materialPoints) && fx.materialPoints.length > 0
      ? fx.materialPoints.slice(0, 4)
      : [
          { x: fx.cx - Math.min(90, stageScale * 0.12), y: fx.cy + 26 },
          { x: fx.cx + Math.min(90, stageScale * 0.12), y: fx.cy + 26 }
        ];
    if (sacrificeT < 1) {
      const colAlpha = Math.sin(sacrificeT * Math.PI) * 0.85;
      const colH = 56 + easeOutCubic(sacrificeT) * 90;
      for (let i = 0; i < rawPts.length; i++) {
        const pt = rawPts[i];
        const cg = ctx.createLinearGradient(pt.x, pt.y - colH, pt.x, pt.y + 18);
        cg.addColorStop(0, 'rgba(254, 243, 199, 0)');
        cg.addColorStop(0.5, 'rgba(250, 204, 21, 0.88)');
        cg.addColorStop(1, 'rgba(245, 158, 11, 0)');
        ctx.save();
        ctx.globalAlpha = colAlpha;
        ctx.fillStyle = cg;
        ctx.fillRect(pt.x - 10, pt.y - colH, 20, colH + 18);
        ctx.restore();
      }
    }

    // Beat 2: Imperial golden seal + rotating 4-point diamond crest + converging tribute orbs at (fx.cx, fx.cy)
    const sealR = Math.max(54, stageScale * 0.18) * (0.74 + easeOutCubic(Math.min(1, t * 1.35)) * 0.32 + burst * 0.2);
    this._drawTilted3dRing(ctx, fx.cx, fx.cy, sealR * 1.12, 0.96, t * 3.0, 0, '#f59e0b', 2.8, env * 0.88, [10, 5]);
    this._drawTilted3dRing(ctx, fx.cx, fx.cy, sealR * 0.84, 0.96, -t * 3.8, 0, '#fef3c7', 1.6, env * 0.72);
    this._drawTilted3dPolygon(ctx, fx.cx, fx.cy, sealR * 0.88, 4, 0.96, t * 2.4, '#facc15', 2.2, env * 0.86);

    if (sacrificeT < 1) {
      const orbCount = Math.max(2, Math.min(4, rawPts.length));
      const orbitR = Math.max(10, sealR * (1.02 - easeOutCubic(sacrificeT) * 0.86));
      for (let i = 0; i < orbCount; i++) {
        const a = (i / orbCount) * TWO_PI + t * 7.2;
        const pt = project3d(fx.cx, fx.cy, Math.cos(a) * orbitR, Math.sin(a) * orbitR * 0.56, Math.sin(a) * orbitR * 0.34);
        ctx.save();
        ctx.globalAlpha = Math.sin(sacrificeT * Math.PI) * 0.95;
        ctx.fillStyle = '#f59e0b';
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(2, 6.4 * pt.scale), 0, TWO_PI);
        ctx.fill();
        ctx.fillStyle = '#fef3c7';
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, Math.max(1.2, 3.0 * pt.scale), 0, TWO_PI);
        ctx.fill();
        ctx.restore();
      }
    }

    // Beat 3: Radiant golden descent pillar & impact shockwave centered on the summoned card
    if (burst > 0) {
      const beamAlpha = Math.sin(burst * Math.PI) * 0.84;
      const bw = 28 + easeOutExpo(burst) * 54;
      const bg = ctx.createLinearGradient(fx.cx, 0, fx.cx, vh);
      bg.addColorStop(0, 'rgba(245, 158, 11, 0)');
      bg.addColorStop(0.44, 'rgba(250, 204, 21, 0.8)');
      bg.addColorStop(0.55, 'rgba(254, 243, 199, 0.95)');
      bg.addColorStop(1, 'rgba(245, 158, 11, 0)');
      ctx.save();
      ctx.globalAlpha = beamAlpha;
      ctx.fillStyle = bg;
      ctx.fillRect(fx.cx - bw * 0.5, 0, bw, vh);
      ctx.restore();
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, 24 + easeOutExpo(burst) * stageScale * 0.36, 0.94, burst * 3.6, 0, '#fef3c7', 3.4 * (1 - burst) + 0.6, (1 - burst) * 0.94);
    }
  }

  _renderLethalFinisherStage(ctx, fx, t, vw, vh) {
    const stageScale = Math.min(vw, vh);
    const lockT = Math.min(1, t / 0.32);
    const slashT = t >= 0.22 ? Math.min(1, (t - 0.22) / 0.5) : 0;
    const shockT = t >= 0.32 ? Math.min(1, (t - 0.32) / 0.68) : 0;
    const env = t < 0.14 ? t / 0.14 : (t > 0.8 ? Math.max(0, (1 - t) / 0.2) : 1);

    // Beat 1: Dark radial focus vignette + crimson-gold targeting reticle + charged lance beam
    const vigR = Math.max(vw, vh) * 0.72;
    const vig = ctx.createRadialGradient(fx.cx, fx.cy, 22, fx.cx, fx.cy, vigR);
    vig.addColorStop(0, 'rgba(239, 68, 68, 0.16)');
    vig.addColorStop(0.32, 'rgba(15, 10, 20, 0.45)');
    vig.addColorStop(1, 'rgba(2, 6, 18, 0.74)');
    ctx.save();
    ctx.globalAlpha = env * 0.88;
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, vw, vh);
    ctx.restore();

    if (lockT < 1) {
      const retAlpha = Math.sin(lockT * Math.PI) * 0.95;
      const retR = 88 * (1.28 - easeOutCubic(lockT) * 0.52);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, retR, 0.78, t * 8, 0, '#ef4444', 3.2, retAlpha, [12, 6]);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, retR * 0.66, 0.78, -t * 10, 0, '#facc15', 2.0, retAlpha * 0.9);
      ctx.save();
      ctx.globalAlpha = retAlpha * 0.9;
      ctx.strokeStyle = '#fde047';
      ctx.lineWidth = 2.4;
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2;
        const r1 = retR * 0.8;
        const r2 = retR * 1.24;
        ctx.beginPath();
        ctx.moveTo(fx.cx + Math.cos(a) * r1, fx.cy + Math.sin(a) * r1);
        ctx.lineTo(fx.cx + Math.cos(a) * r2, fx.cy + Math.sin(a) * r2);
        ctx.stroke();
      }
      ctx.restore();

      const headT = easeOutExpo(Math.min(1, lockT * 1.35));
      const ex = fx.x1 + (fx.cx - fx.x1) * headT;
      const ey = fx.y1 + (fx.cy - fx.y1) * headT;
      ctx.save();
      ctx.globalAlpha = Math.min(1, lockT * 2.2) * (1 - lockT * 0.35);
      const beamGrad = ctx.createLinearGradient(fx.x1, fx.y1, ex, ey);
      beamGrad.addColorStop(0, 'rgba(239, 68, 68, 0.15)');
      beamGrad.addColorStop(0.55, '#ef4444');
      beamGrad.addColorStop(0.85, '#facc15');
      beamGrad.addColorStop(1, '#ffffff');
      ctx.strokeStyle = beamGrad;
      ctx.lineWidth = 10;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(fx.x1, fx.y1);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(fx.x1, fx.y1);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
    }

    // Beat 2: Dual diagonal X crescent cross-slashes + 8-ray procedural shatter fracture lines
    if (slashT > 0 && slashT < 1) {
      const sProgress = easeOutExpo(Math.min(1, slashT * 1.55));
      const sAlpha = slashT < 0.25 ? slashT / 0.25 : Math.max(0, (1 - slashT) / 0.75);
      const slashLen = Math.max(105, stageScale * 0.22);
      [-0.62, 0.62].forEach((angle, idx) => {
        ctx.save();
        ctx.translate(fx.cx, fx.cy);
        ctx.rotate(angle);
        ctx.globalAlpha = sAlpha;
        const grad = ctx.createLinearGradient(-slashLen, 0, slashLen, 0);
        grad.addColorStop(0, 'rgba(255,255,255,0)');
        grad.addColorStop(0.4, idx === 0 ? '#ef4444' : '#facc15');
        grad.addColorStop(0.5, '#ffffff');
        grad.addColorStop(0.6, idx === 0 ? '#facc15' : '#ef4444');
        grad.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = grad;
        const span = slashLen * sProgress;
        const thick = 18 * (1 - slashT * 0.45);
        ctx.beginPath();
        ctx.moveTo(-span, 0);
        ctx.quadraticCurveTo(0, -thick, span, 0);
        ctx.quadraticCurveTo(0, thick * 0.42, -span, 0);
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      });

      const rayMax = Math.max(90, stageScale * 0.28) * easeOutExpo(slashT);
      ctx.save();
      ctx.globalAlpha = sAlpha * 0.85;
      ctx.strokeStyle = '#fef08a';
      ctx.lineWidth = 2.2;
      for (let r = 0; r < 8; r++) {
        const baseA = (r / 8) * TWO_PI + 0.18;
        const midR = rayMax * 0.48;
        const jag = (r % 2 === 0 ? 1 : -1) * 0.14;
        ctx.beginPath();
        ctx.moveTo(fx.cx, fx.cy);
        ctx.lineTo(fx.cx + Math.cos(baseA + jag) * midR, fx.cy + Math.sin(baseA + jag) * midR);
        ctx.lineTo(fx.cx + Math.cos(baseA) * rayMax, fx.cy + Math.sin(baseA) * rayMax);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Beat 3: Expanding tilted 3D double shockwave rings + supernova core glow
    if (shockT > 0) {
      const shFade = 1 - shockT;
      const ringR = 28 + easeOutExpo(shockT) * stageScale * 0.44;
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, ringR, 0.9, shockT * 3.8, 0, '#ef4444', 4.2 * shFade + 0.8, shFade * 0.94);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, ringR * 0.72, 0.9, -shockT * 4.6, 0, '#fde047', 2.8 * shFade + 0.5, shFade * 0.88);
      if (shockT < 0.65) {
        const coreT = shockT / 0.65;
        const coreR = 76 * (0.4 + coreT);
        const cg = ctx.createRadialGradient(fx.cx, fx.cy, 2, fx.cx, fx.cy, coreR);
        cg.addColorStop(0, '#ffffff');
        cg.addColorStop(0.32, 'rgba(250, 204, 21, 0.88)');
        cg.addColorStop(0.68, 'rgba(239, 68, 68, 0.55)');
        cg.addColorStop(1, 'rgba(239, 68, 68, 0)');
        ctx.save();
        ctx.globalAlpha = Math.sin(coreT * Math.PI) * 0.92;
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(fx.cx, fx.cy, coreR, 0, TWO_PI);
        ctx.fill();
        ctx.restore();
      }
    }
  }

  _renderEffect(ctx, fx, t) {
    const e = easeOutCubic(t);
    const fadeOut = 1 - t;
    const vw = this.width || 1280;
    const vh = this.height || 720;

    if (fx.type === 'slamRing') {
      const r = 18 + e * fx.maxR;
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, r, 0.92, t * 1.4, 0, fx.color, 3.2 * fadeOut + 0.6, fadeOut * 0.9);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, r * 0.68, 0.92, -t * 2, 0, '#ffffff', 1.6 * fadeOut, fadeOut * 0.65);
    } else if (fx.type === 'trail') {
      const headT = easeOutCubic(Math.min(1, t * 1.25));
      const tailT = Math.max(0, headT - 0.35);
      const mx = (fx.x1 + fx.x2) * 0.5;
      const my = (fx.y1 + fx.y2) * 0.5 + fx.curve;
      const evalQuad = (u) => ({
        x: (1 - u) * (1 - u) * fx.x1 + 2 * (1 - u) * u * mx + u * u * fx.x2,
        y: (1 - u) * (1 - u) * fx.y1 + 2 * (1 - u) * u * my + u * u * fx.y2
      });
      ctx.save();
      ctx.globalAlpha = Math.sin(t * Math.PI) * 0.95;
      ctx.strokeStyle = fx.color;
      ctx.lineWidth = 3.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      const steps = 10;
      for (let s = 0; s <= steps; s++) {
        const u = tailT + (headT - tailT) * (s / steps);
        const pt = evalQuad(u);
        if (s === 0) ctx.moveTo(pt.x, pt.y);
        else ctx.lineTo(pt.x, pt.y);
      }
      ctx.stroke();
      const head = evalQuad(headT);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(head.x, head.y, 4.2, 0, TWO_PI);
      ctx.fill();
      ctx.restore();
    } else if (fx.type === 'fusionHelix') {
      // Twin opposing 3D helices collapsing inward then bursting
      const collapse = t < 0.55 ? 1 - easeOutCubic(t / 0.55) * 0.68 : 0.32 + easeOutCubic((t - 0.55) / 0.45) * 1.1;
      const radius = 84 * collapse;
      const alpha = t < 0.75 ? Math.min(1, t * 3.5) : (1 - t) / 0.25;
      [0, Math.PI].forEach((phase, idx) => {
        ctx.save();
        ctx.globalAlpha = alpha * 0.88;
        ctx.strokeStyle = idx === 0 ? '#e879f9' : '#818cf8';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        for (let s = 0; s <= 28; s++) {
          const u = s / 28;
          const a = phase + u * TWO_PI * 1.6 + t * 9;
          const r = radius * (1 - u * 0.45);
          const x3 = Math.cos(a) * r;
          const y3 = (u - 0.5) * 78 * collapse;
          const z3 = Math.sin(a) * r;
          const pt = project3d(fx.cx, fx.cy, x3, y3, z3);
          if (s === 0) ctx.moveTo(pt.sx, pt.sy);
          else ctx.lineTo(pt.sx, pt.sy);
        }
        ctx.stroke();
        ctx.restore();
      });
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, 34 + e * 76, 0.95, t * 5, 0, '#f0abfc', 2.5 * fadeOut, alpha * 0.75);
    } else if (fx.type === 'synchroRings') {
      // Vertical volumetric light pillar + 3 tilted 3D emerald/silver tuning rings descending
      const beamAlpha = Math.sin(t * Math.PI) * 0.62;
      const grad = ctx.createLinearGradient(fx.cx, fx.cy - 150, fx.cx, fx.cy + 85);
      grad.addColorStop(0, 'rgba(134, 239, 172, 0)');
      grad.addColorStop(0.45, 'rgba(134, 239, 172, 0.72)');
      grad.addColorStop(0.65, 'rgba(255, 255, 255, 0.85)');
      grad.addColorStop(1, 'rgba(134, 239, 172, 0)');
      ctx.save();
      ctx.globalAlpha = beamAlpha;
      ctx.fillStyle = grad;
      const bw = 38 * (1 + e * 0.45);
      ctx.fillRect(fx.cx - bw * 0.5, fx.cy - 150, bw, 235);
      ctx.restore();

      for (let rIdx = 0; rIdx < 3; rIdx++) {
        const yOff = -58 + rIdx * 28 + e * 38;
        const rad = 46 + rIdx * 11 + e * 32;
        this._drawTilted3dRing(
          ctx, fx.cx, fx.cy + yOff, rad, 1.05, t * 4.5 * (rIdx % 2 === 0 ? 1 : -1), 0,
          rIdx === 1 ? '#ffffff' : '#4ade80', 2.8 * fadeOut + 0.6, fadeOut * 0.92
        );
      }
    } else if (fx.type === 'xyzGalaxy') {
      // Dark singularity core + 3D tilted golden orbital galaxy rings
      const pull = t < 0.45 ? 1 - easeOutCubic(t / 0.45) * 0.55 : 0.45 + easeOutExpo((t - 0.45) / 0.55) * 1.2;
      const alpha = t < 0.7 ? Math.min(1, t * 4) : (1 - t) / 0.3;
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, 74 * pull, 1.0, -t * 7, 0, '#fbbf24', 3.4 * alpha, alpha * 0.9, [14, 7]);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, 52 * pull, 0.72, t * 9, 0, '#a78bfa', 2.4 * alpha, alpha * 0.8);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, 30 * pull, 1.1, -t * 11, 0, '#fef08a', 2.0 * alpha, alpha * 0.85);
      // Core flash at supernova moment
      if (t >= 0.42 && t <= 0.78) {
        const flashT = (t - 0.42) / 0.36;
        ctx.save();
        ctx.globalAlpha = Math.sin(flashT * Math.PI) * 0.9;
        const g = ctx.createRadialGradient(fx.cx, fx.cy, 2, fx.cx, fx.cy, 62 * (0.5 + flashT));
        g.addColorStop(0, '#ffffff');
        g.addColorStop(0.35, 'rgba(251, 191, 36, 0.85)');
        g.addColorStop(1, 'rgba(251, 191, 36, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(fx.cx, fx.cy, 62 * (0.5 + flashT), 0, TWO_PI);
        ctx.fill();
        ctx.restore();
      }
    } else if (fx.type === 'linkCircuit') {
      // 3D perspective cyan hexagonal circuit grid + directional arrow flashes
      const scaleR = 26 + easeOutExpo(t) * 66;
      const alpha = fadeOut * 0.95;
      const tilt = 0.85;
      const drawHex = (rad, rot, col, lw) => {
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        ctx.beginPath();
        for (let i = 0; i <= 6; i++) {
          const a = (i / 6) * TWO_PI + rot;
          const rx = Math.cos(a) * rad;
          const ry = Math.sin(a) * rad;
          const pt = project3d(fx.cx, fx.cy, rx, ry * Math.cos(tilt), ry * Math.sin(tilt));
          if (i === 0) ctx.moveTo(pt.sx, pt.sy);
          else ctx.lineTo(pt.sx, pt.sy);
        }
        ctx.stroke();
        ctx.restore();
      };
      drawHex(scaleR, -0.35 + e * 0.35, '#38bdf8', 3.0);
      drawHex(scaleR * 0.68, 0.35 - e * 0.35, '#93c5fd', 1.8);
      // 4 cardinal glowing circuit nodes
      [0, Math.PI * 0.5, Math.PI, Math.PI * 1.5].forEach((a) => {
        const rx = Math.cos(a) * (scaleR + 10);
        const ry = Math.sin(a) * (scaleR + 10);
        const pt = project3d(fx.cx, fx.cy, rx, ry * Math.cos(tilt), ry * Math.sin(tilt));
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.fillStyle = '#facc15';
        ctx.beginPath();
        ctx.arc(pt.sx, pt.sy, 3.8 * pt.scale, 0, TWO_PI);
        ctx.fill();
        ctx.restore();
      });
    } else if (fx.type === 'ritualSigil') {
      // 3D tilted sacred double-triangle geometric sigil + outer halo
      const rad = 28 + e * 62;
      const alpha = fadeOut * 0.92;
      const tilt = 0.94;
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, rad, tilt, t * 2.5, 0, '#60a5fa', 2.6, alpha, [10, 5]);
      [0, Math.PI].forEach((offset) => {
        ctx.save();
        ctx.globalAlpha = alpha * 0.88;
        ctx.strokeStyle = offset === 0 ? '#93c5fd' : '#38bdf8';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        for (let i = 0; i <= 3; i++) {
          const a = offset + (i / 3) * TWO_PI + t * 2.1;
          const rx = Math.cos(a) * rad * 0.82;
          const ry = Math.sin(a) * rad * 0.82;
          const pt = project3d(fx.cx, fx.cy, rx, ry * Math.cos(tilt), ry * Math.sin(tilt));
          if (i === 0) ctx.moveTo(pt.sx, pt.sy);
          else ctx.lineTo(pt.sx, pt.sy);
        }
        ctx.stroke();
        ctx.restore();
      });
    } else if (fx.type === 'battleSlash') {
      // Tapered glowing crescent slash arc
      const progress = easeOutExpo(Math.min(1, t * 1.7));
      const alpha = t < 0.35 ? t / 0.35 : (1 - t) / 0.65;
      const len = fx.isHeavy ? 92 : 68;
      ctx.save();
      ctx.translate(fx.cx, fx.cy);
      ctx.rotate(fx.angle);
      ctx.globalAlpha = alpha;
      const grad = ctx.createLinearGradient(-len, 0, len, 0);
      grad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      grad.addColorStop(0.45, fx.isDirect ? '#fb7185' : '#facc15');
      grad.addColorStop(0.55, '#ffffff');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      const span = len * progress;
      const thickness = (fx.isHeavy ? 14 : 9) * (1 - t * 0.55);
      ctx.moveTo(-span, 0);
      ctx.quadraticCurveTo(0, -thickness, span, 0);
      ctx.quadraticCurveTo(0, thickness * 0.38, -span, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    } else if (fx.type === 'pendulumArcs') {
      // Twin parabolic Pendulum scale light arcs converging into a prismatic burst
      const alpha = t < 0.25 ? t / 0.25 : fadeOut / 0.75;
      const headT = easeOutCubic(Math.min(1, t * 1.45));
      const tailT = Math.max(0, headT - 0.55);
      const pts = fx.points;
      const colors = ['#34d399', '#38bdf8'];
      pts.forEach((pt, idx) => {
        const mx = (pt.x + fx.cx) * 0.5;
        const my = Math.max(18, Math.min(pt.y, fx.cy) - 86);
        const evalArc = (u) => ({
          x: (1 - u) * (1 - u) * pt.x + 2 * (1 - u) * u * mx + u * u * fx.cx,
          y: (1 - u) * (1 - u) * pt.y + 2 * (1 - u) * u * my + u * u * fx.cy
        });
        ctx.save();
        ctx.globalAlpha = alpha * 0.92;
        ctx.strokeStyle = colors[idx % 2];
        ctx.lineWidth = 4.2 * (1 - t * 0.45);
        ctx.lineCap = 'round';
        ctx.beginPath();
        const steps = 14;
        for (let s = 0; s <= steps; s++) {
          const u = tailT + (headT - tailT) * (s / steps);
          const p = evalArc(u);
          if (s === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        }
        ctx.stroke();
        const head = evalArc(headT);
        ctx.fillStyle = '#fef08a';
        ctx.beginPath();
        ctx.arc(head.x, head.y, 4.8 * (1 - t * 0.4), 0, TWO_PI);
        ctx.fill();
        ctx.restore();
      });
      if (t >= 0.45) {
        const bt = (t - 0.45) / 0.55;
        const br = 18 + easeOutCubic(bt) * 82;
        this._drawTilted3dRing(ctx, fx.cx, fx.cy, br, 0.9, bt * 3.2, 0, '#2dd4bf', 3.0 * (1 - bt), (1 - bt) * 0.88);
        this._drawTilted3dRing(ctx, fx.cx, fx.cy, br * 0.72, 0.9, -bt * 4.4, 0, '#facc15', 2.0 * (1 - bt), (1 - bt) * 0.75);
      }
    } else if (fx.type === 'chainRipple') {
      // Escalating Chain Link 3D concentric pulse rings
      const rings = Math.min(3, 1 + Math.floor((fx.chainLink - 1) / 2));
      const baseMax = 56 + Math.min(40, (fx.chainLink - 1) * 7);
      for (let i = 0; i < rings; i++) {
        const localT = Math.max(0, Math.min(1, t * 1.2 - i * 0.14));
        if (localT <= 0 || localT >= 1) continue;
        const r = 16 + easeOutExpo(localT) * (baseMax - i * 10);
        const col = i === 0 ? (fx.chainLink >= 3 ? '#facc15' : '#38bdf8') : '#ffffff';
        this._drawTilted3dRing(
          ctx, fx.cx, fx.cy, r, 0.88,
          (i % 2 === 0 ? 1 : -1) * localT * 3.5, 0,
          col, (2.8 - i * 0.5) * (1 - localT) + 0.5, (1 - localT) * 0.92,
          i === 0 ? [10, 4] : null
        );
      }
    } else if (fx.type === 'attackBeam') {
      // Directional strike trajectory leading into battle impact
      const headT = easeOutExpo(Math.min(1, t * 1.8));
      const tailT = Math.max(0, headT - 0.52);
      const alpha = t < 0.35 ? t / 0.35 : (1 - t) / 0.65;
      const sx = fx.x1 + (fx.x2 - fx.x1) * tailT;
      const sy = fx.y1 + (fx.y2 - fx.y1) * tailT;
      const ex = fx.x1 + (fx.x2 - fx.x1) * headT;
      const ey = fx.y1 + (fx.y2 - fx.y1) * headT;
      ctx.save();
      ctx.globalAlpha = alpha * 0.9;
      const grad = ctx.createLinearGradient(sx, sy, ex, ey);
      grad.addColorStop(0, 'rgba(255,255,255,0)');
      grad.addColorStop(0.65, fx.isLethal ? '#ef4444' : (fx.isDirect ? '#fb7185' : '#facc15'));
      grad.addColorStop(1, fx.isLethal ? '#fef08a' : '#ffffff');
      ctx.strokeStyle = grad;
      ctx.lineWidth = fx.isLethal ? 9 : (fx.isDirect ? 6 : 4.5);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(sx, sy);
      ctx.lineTo(ex, ey);
      ctx.stroke();
      ctx.restore();
    } else if (fx.type === 'banishVortex') {
      // Dimensional rift collapsing inward with violet/cyan energy rings
      const shrink = 1 - easeOutCubic(t) * 0.78;
      const alpha = t < 0.25 ? t / 0.25 : fadeOut / 0.75;
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, 62 * shrink, 0.92, -t * 9, 0, '#a855f7', 3.0 * alpha, alpha * 0.9, [8, 5]);
      this._drawTilted3dRing(ctx, fx.cx, fx.cy, 42 * shrink, 0.74, t * 11, 0, '#38bdf8', 2.2 * alpha, alpha * 0.85);
    } else if (fx.type === 'stageFlash') {
      this._renderStageFlash(ctx, fx, t, vw, vh);
    } else if (fx.type === 'ritualAltarStage') {
      this._renderRitualAltarStage(ctx, fx, t, vw, vh);
    } else if (fx.type === 'fusionVortexStage') {
      this._renderFusionVortexStage(ctx, fx, t, vw, vh);
    } else if (fx.type === 'synchroHighwayStage') {
      this._renderSynchroHighwayStage(ctx, fx, t, vw, vh);
    } else if (fx.type === 'xyzOverlayStage') {
      this._renderXyzOverlayStage(ctx, fx, t, vw, vh);
    } else if (fx.type === 'tributePillarStage') {
      this._renderTributePillarStage(ctx, fx, t, vw, vh);
    } else if (fx.type === 'lethalFinisherStage') {
      this._renderLethalFinisherStage(ctx, fx, t, vw, vh);
    } else if (fx.type === 'bossCutInStage') {
      this._renderBossCutInStage(ctx, fx, t, vw, vh);
    }
  }

  _renderBossCutInStage(ctx, fx, t, vw, vh) {
    const env = t < 0.1 ? t / 0.1 : (t > 0.82 ? (1 - t) / 0.18 : 1);
    if (env <= 0.005) return;

    const cx = Number.isFinite(fx.cx) ? fx.cx : vw * 0.5;
    const cy = Number.isFinite(fx.cy) ? fx.cy : vh * 0.46;

    // 1. Subtle warm-obsidian atmospheric vignette framing the battlefield
    this._drawStageVignette(ctx, vw, vh, cx, cy, 'rgba(8, 6, 4, 0.72)', env * 0.34);

    // 2. High-velocity diagonal luminous speed-streaks & gold embers behind the DOM cutout
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(-0.1135); // Matches -6.5deg CSS slash ribbon
    const bandHalfH = Math.max(64, Math.min(130, vh * 0.155));
    const lineCount = isMobileViewport() ? 10 : 20;
    ctx.lineCap = 'round';
    for (let i = 0; i < lineCount; i++) {
      const seed = (i * 0.6180339887) % 1;
      const ly = (seed - 0.5) * bandHalfH * 2.15;
      const speed = 1.35 + (i % 4) * 0.42;
      const offset = ((t * speed + seed) % 1.45) - 0.725;
      const lx = offset * vw * 1.18;
      const len = 85 + (i % 5) * 58;
      const streakGrad = ctx.createLinearGradient(lx - len * 0.5, ly, lx + len * 0.5, ly);
      const midCol = i % 3 === 0 ? '#fef3c7' : (i % 2 === 0 ? fx.color : '#f5c542');
      streakGrad.addColorStop(0, 'rgba(255, 255, 255, 0)');
      streakGrad.addColorStop(0.5, midCol);
      streakGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.globalAlpha = env * (i % 3 === 0 ? 0.58 : 0.34);
      ctx.strokeStyle = streakGrad;
      ctx.lineWidth = i % 4 === 0 ? 2.8 : 1.4;
      ctx.beginPath();
      ctx.moveTo(lx - len * 0.5, ly);
      ctx.lineTo(lx + len * 0.5, ly);
      ctx.stroke();
    }
    ctx.restore();

    // 3. Soft radial gold-accent impact pulse on entrance only (no flat wireframe polygons)
    if (t < 0.34) {
      const bt = t / 0.34;
      const rad = 40 + easeOutExpo(bt) * Math.max(180, Math.min(vw, vh) * 0.42);
      ctx.save();
      ctx.globalAlpha = (1 - bt) * 0.36;
      const glow = ctx.createRadialGradient(cx, cy, rad * 0.25, cx, cy, rad);
      glow.addColorStop(0, 'rgba(254, 243, 199, 0.75)');
      glow.addColorStop(0.55, fx.color);
      glow.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(cx, cy, rad, 0, TWO_PI);
      ctx.fill();
      ctx.restore();
    }
  }

  // ==================== PUBLIC VFX TRIGGERS ====================

  playBossCutInStage3d(accentColor = '#f5c542', secondaryColor = '#d97706', cx = null, cy = null) {
    if (prefersReducedMotion()) return;
    const vw = this.width || (typeof window !== 'undefined' ? window.innerWidth : 1280) || 1280;
    const vh = this.height || (typeof window !== 'undefined' ? window.innerHeight : 720) || 720;
    const safeCx = Number.isFinite(cx) ? cx : vw * 0.5;
    const safeCy = Number.isFinite(cy) ? cy : vh * 0.46;
    const accent = typeof accentColor === 'string' && accentColor.trim() ? accentColor : '#f5c542';
    const secondary = typeof secondaryColor === 'string' && secondaryColor.trim() ? secondaryColor : '#d97706';

    this.effects.push({
      type: 'bossCutInStage',
      cx: safeCx,
      cy: safeCy,
      color: accent,
      secondary,
      age: 0,
      life: 1.65
    });
    this.effects.push({
      type: 'stageFlash',
      cx: safeCx,
      cy: safeCy,
      color: accent,
      secondary: '#f5c542',
      isBoss: true,
      age: 0,
      life: 0.28
    });
    const isCompact = isMobileViewport();
    this._spawnBurst3d(safeCx, safeCy, isCompact ? 18 : 30, accent, { speed: 300, size: 3.4, life: 1.0, shape: 'spark' });
    this._spawnBurst3d(safeCx, safeCy, isCompact ? 12 : 20, '#f5c542', { speed: 225, size: 3.0, life: 1.15, shape: 'shard' });
    this._wake();
  }

  playSummonSlam3d(cx, cy, color = '#38bdf8') {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 74, color, age: 0, life: 0.68 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 52, color: '#ffffff', age: -0.09, life: 0.54 });
    this._spawnBurst3d(cx, cy, 20, color, { speed: 190, size: 3.0, life: 0.62, shape: 'spark' });
    this._wake();
  }

  playFusion3d(cx, cy, materialPoints = [], opts = {}) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const isBoss = Boolean(opts?.isBoss);
    const matCount = Array.isArray(materialPoints) ? materialPoints.length : 0;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#e879f9');
    this.effects.push({ type: 'fusionVortexStage', cx, cy, materialCount: matCount, isBoss, age: 0, life: 1.5 });
    this.effects.push({ type: 'fusionHelix', cx, cy, age: -0.15, life: 1.05 });
    this.effects.push({ type: 'stageFlash', cx, cy, color: '#e879f9', secondary: '#f43f5e', isBoss, age: -0.58, life: 0.34 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 108, color: '#e879f9', age: -0.62, life: 0.72 });
    this._spawnBurst3d(cx, cy, 28, '#e879f9', { speed: 245, size: 3.6, life: 0.92 });
    this._spawnBurst3d(cx, cy, 16, '#f43f5e', { speed: 195, size: 2.8, life: 0.78, shape: 'spark' });
    this._wake();
  }

  playSynchro3d(cx, cy, materialPoints = [], opts = {}) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const isBoss = Boolean(opts?.isBoss);
    const matCount = Array.isArray(materialPoints) ? materialPoints.length : 0;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#4ade80');
    this.effects.push({ type: 'synchroHighwayStage', cx, cy, levelOrRank: opts?.levelOrRank || 0, materialCount: matCount, isBoss, age: 0, life: 1.45 });
    this.effects.push({ type: 'synchroRings', cx, cy, age: -0.12, life: 1.05 });
    this.effects.push({ type: 'stageFlash', cx, cy, color: '#4ade80', secondary: '#86efac', isBoss, age: -0.56, life: 0.32 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 104, color: '#4ade80', age: -0.58, life: 0.7 });
    this._spawnBurst3d(cx, cy, 26, '#86efac', { speed: 255, size: 3.4, life: 0.88 });
    this._spawnBurst3d(cx, cy, 16, '#ffffff', { speed: 215, size: 2.6, life: 0.76, shape: 'spark' });
    this._wake();
  }

  playXyz3d(cx, cy, materialPoints = [], opts = {}) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const isBoss = Boolean(opts?.isBoss);
    const matCount = Array.isArray(materialPoints) ? materialPoints.length : 0;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#fbbf24');
    this.effects.push({ type: 'xyzOverlayStage', cx, cy, levelOrRank: opts?.levelOrRank || 0, materialCount: matCount, isBoss, age: 0, life: 1.55 });
    this.effects.push({ type: 'xyzGalaxy', cx, cy, age: -0.14, life: 1.12 });
    this.effects.push({ type: 'stageFlash', cx, cy, color: '#fbbf24', secondary: '#a855f7', isBoss, age: -0.62, life: 0.36 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 112, color: '#fbbf24', age: -0.64, life: 0.74 });
    this._spawnBurst3d(cx, cy, 28, '#fbbf24', { speed: 265, size: 3.6, life: 0.94 });
    this._spawnBurst3d(cx, cy, 16, '#a855f7', { speed: 205, size: 3.0, life: 0.82 });
    this._wake();
  }

  playLink3d(cx, cy, materialPoints = []) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#38bdf8');
    this.effects.push({ type: 'linkCircuit', cx, cy, age: 0, life: 0.96 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 88, color: '#38bdf8', age: -0.26, life: 0.64 });
    this._spawnBurst3d(cx, cy, 28, '#38bdf8', { speed: 240, size: 3.2, life: 0.82, shape: 'spark' });
    this._spawnBurst3d(cx, cy, 14, '#facc15', { speed: 180, size: 3.0, life: 0.72 });
    this._wake();
  }

  playRitual3d(cx, cy, materialPoints = [], opts = {}) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const isBoss = Boolean(opts?.isBoss);
    const matCount = Array.isArray(materialPoints) ? materialPoints.length : 0;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#38bdf8');
    this.effects.push({ type: 'ritualAltarStage', cx, cy, levelOrRank: opts?.levelOrRank || 0, materialCount: matCount, isBoss, age: 0, life: 1.45 });
    this.effects.push({ type: 'ritualSigil', cx, cy, age: -0.1, life: 1.05 });
    this.effects.push({ type: 'stageFlash', cx, cy, color: '#38bdf8', secondary: '#60a5fa', isBoss, age: -0.56, life: 0.34 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 102, color: '#60a5fa', age: -0.58, life: 0.7 });
    this._spawnBurst3d(cx, cy, 26, '#60a5fa', { speed: 215, size: 3.5, life: 0.88 });
    this._spawnBurst3d(cx, cy, 14, '#e0f2fe', { speed: 185, size: 2.6, life: 0.74, shape: 'spark' });
    this._wake();
  }

  playTribute3d(materialPoints = [], cx, cy, color = '#facc15', opts = {}) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const safeMats = Array.isArray(materialPoints)
      ? materialPoints.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y)).slice(0, 4)
      : [];
    this._spawnMaterialTrails(safeMats, cx, cy, color);
    if (opts?.stageCinematic) {
      const isBoss = Boolean(opts?.isBoss);
      this.effects.push({
        type: 'tributePillarStage',
        cx,
        cy,
        materialPoints: safeMats,
        materialCount: safeMats.length,
        levelOrRank: opts?.levelOrRank || 0,
        isBoss,
        color,
        age: 0,
        life: 1.35
      });
      this.effects.push({ type: 'stageFlash', cx, cy, color: '#facc15', secondary: '#f59e0b', isBoss, age: -0.5, life: 0.3 });
      this.effects.push({ type: 'slamRing', cx, cy, maxR: 100, color: '#f59e0b', age: -0.54, life: 0.68 });
      this.effects.push({ type: 'slamRing', cx, cy, maxR: 66, color: '#fef3c7', age: -0.6, life: 0.56 });
      this._spawnBurst3d(cx, cy, 24, '#f59e0b', { speed: 230, size: 3.4, life: 0.84, shape: 'spark' });
      this._spawnBurst3d(cx, cy, 14, '#fef3c7', { speed: 185, size: 2.6, life: 0.72, shape: 'spark' });
    } else {
      this.effects.push({ type: 'slamRing', cx, cy, maxR: 86, color, age: 0, life: 0.78 });
      this.effects.push({ type: 'slamRing', cx, cy, maxR: 56, color: '#ffffff', age: -0.08, life: 0.56 });
      this._spawnBurst3d(cx, cy, 24, color, { speed: 220, size: 3.4, life: 0.76, shape: 'spark' });
    }
    this._wake();
  }

  playPendulum3d(scalePoints = [], cx, cy) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const vw = this.width || (typeof window !== 'undefined' ? window.innerWidth : 1280) || 1280;
    const vh = this.height || (typeof window !== 'undefined' ? window.innerHeight : 720) || 720;
    const validPts = Array.isArray(scalePoints)
      ? scalePoints.filter((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y))
      : [];
    const spread = Math.min(120, Math.max(48, vw * 0.28));
    const fallbackY = Math.min(vh - 18, Math.max(24, cy + 54));
    const arcPoints = validPts.length >= 2
      ? validPts.slice(0, 2)
      : [
          { x: Math.max(16, cx - spread), y: fallbackY },
          { x: Math.min(vw - 16, cx + spread), y: fallbackY }
        ];
    this.effects.push({ type: 'pendulumArcs', points: arcPoints, cx, cy, age: 0, life: 0.92 });
    this._spawnBurst3d(cx, cy, 22, '#2dd4bf', { speed: 230, size: 3.4, life: 0.82 });
    this._spawnBurst3d(cx, cy, 14, '#facc15', { speed: 190, size: 2.6, life: 0.72, shape: 'spark' });
    this._wake();
  }

  playChainLink3d(cx, cy, chainLink = 1) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    const link = Math.max(1, Number(chainLink) || 1);
    this.effects.push({ type: 'chainRipple', cx, cy, chainLink: link, age: 0, life: 0.58 });
    this._spawnBurst3d(cx, cy, Math.min(24, 10 + link * 3), link >= 3 ? '#facc15' : '#38bdf8', {
      speed: 170 + link * 16,
      size: 2.8,
      life: 0.52,
      shape: 'spark'
    });
    this._wake();
  }

  playAttackBeam3d(x1, y1, x2, y2, isDirect = false, isLethal = false) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return;
    this.effects.push({ type: 'attackBeam', x1, y1, x2, y2, isDirect, isLethal: Boolean(isLethal), age: 0, life: 0.28 });
    this._wake();
  }

  playLethalAttack3d(x1, y1, x2, y2, opts = {}) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return;
    this.effects.push({
      type: 'lethalFinisherStage',
      x1,
      y1,
      cx: x2,
      cy: y2,
      isDirect: Boolean(opts?.isDirect),
      isVictory: opts?.isVictory !== false,
      age: 0,
      life: 1.25
    });
    this.effects.push({
      type: 'stageFlash',
      cx: x2,
      cy: y2,
      color: '#ef4444',
      secondary: '#facc15',
      isBoss: true,
      age: -0.22,
      life: 0.36
    });
    this.effects.push({ type: 'slamRing', cx: x2, cy: y2, maxR: 132, color: '#ef4444', age: -0.24, life: 0.72 });
    this.effects.push({ type: 'slamRing', cx: x2, cy: y2, maxR: 88, color: '#fde047', age: -0.32, life: 0.62 });
    this._spawnBurst3d(x2, y2, 34, '#ef4444', { speed: 340, size: 4.0, life: 0.88, shape: 'shard' });
    this._spawnBurst3d(x2, y2, 22, '#fde047', { speed: 270, size: 3.4, life: 0.78, shape: 'spark' });
    this._wake();
  }

  playBattleSlash3d(cx, cy, isDirect = false, isHeavy = false) {
    if (prefersReducedMotion()) return;
    this.effects.push({
      type: 'battleSlash',
      cx, cy,
      angle: -0.68 + (Math.random() - 0.5) * 0.25,
      isDirect,
      isHeavy,
      age: 0,
      life: 0.56
    });
    this.effects.push({
      type: 'slamRing',
      cx, cy,
      maxR: isHeavy ? 96 : 68,
      color: isDirect ? '#fb7185' : '#facc15',
      age: 0,
      life: 0.54
    });
    this._spawnBurst3d(cx, cy, isHeavy ? 32 : 20, isDirect ? '#fb7185' : '#fde047', {
      speed: isHeavy ? 320 : 240,
      size: 3.4,
      life: 0.64,
      shape: 'spark'
    });
    this._wake();
  }

  playShatter3d(cx, cy, color = '#fb7185') {
    if (prefersReducedMotion()) return;
    this._spawnBurst3d(cx, cy, 26, color, { speed: 260, size: 4.2, life: 0.74, shape: 'shard' });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 66, color, age: 0, life: 0.52 });
    this._wake();
  }

  playBanish3d(cx, cy) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    this.effects.push({ type: 'banishVortex', cx, cy, age: 0, life: 0.62 });
    this._spawnBurst3d(cx, cy, 22, '#a855f7', { speed: 220, size: 3.6, life: 0.7, shape: 'shard' });
    this._spawnBurst3d(cx, cy, 12, '#38bdf8', { speed: 170, size: 2.6, life: 0.58, shape: 'spark' });
    this._wake();
  }

  playActivation3d(cx, cy, color = '#10b981', kind = 'SPELL') {
    if (prefersReducedMotion()) return;
    if (kind === 'TRAP') {
      this.effects.push({ type: 'slamRing', cx, cy, maxR: 76, color, age: 0, life: 0.64 });
      this.effects.push({ type: 'slamRing', cx, cy, maxR: 48, color: '#fbcfe8', age: -0.08, life: 0.52 });
      this._spawnBurst3d(cx, cy, 20, color, { speed: 220, size: 3.2, life: 0.62, shape: 'shard' });
    } else {
      this.effects.push({ type: 'slamRing', cx, cy, maxR: 78, color, age: 0, life: 0.68 });
      this.effects.push({ type: 'slamRing', cx, cy, maxR: 52, color: '#a7f3d0', age: -0.1, life: 0.54 });
      this._spawnBurst3d(cx, cy, 22, color, { speed: 210, size: 3.0, life: 0.64, shape: 'spark' });
    }
    this._wake();
  }

  clearVfx3d() {
    this.effects.length = 0;
    for (let i = 0; i < this.poolSize; i++) {
      this.particles[i].active = false;
    }
    if (this.ctx) {
      this.ctx.clearRect(0, 0, this.width, this.height);
    }
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  getActiveVfxCount() {
    let n = this.effects.length;
    for (let i = 0; i < this.poolSize; i++) {
      if (this.particles[i].active) n++;
    }
    return n;
  }
}

export const vfx3d = new Vfx3dCanvasEngine();
