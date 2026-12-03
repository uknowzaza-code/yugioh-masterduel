/**
 * Yu-Gi-Oh! Master Duel Web — 60fps 3D-Projected Canvas VFX Engine
 *
 * Technical Artist Budgets:
 * - Zero external dependencies (no Three.js CDN risk)
 * - Pre-allocated particle ring buffer (260 PC / 120 Mobile) — zero GC churn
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

  _renderEffect(ctx, fx, t) {
    const e = easeOutCubic(t);
    const fadeOut = 1 - t;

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
      grad.addColorStop(0.65, fx.isDirect ? '#fb7185' : '#facc15');
      grad.addColorStop(1, '#ffffff');
      ctx.strokeStyle = grad;
      ctx.lineWidth = fx.isDirect ? 6 : 4.5;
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
    }
  }

  // ==================== PUBLIC VFX TRIGGERS ====================

  playSummonSlam3d(cx, cy, color = '#38bdf8') {
    if (prefersReducedMotion()) return;
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 74, color, age: 0, life: 0.68 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 52, color: '#ffffff', age: -0.09, life: 0.54 });
    this._spawnBurst3d(cx, cy, 20, color, { speed: 190, size: 3.0, life: 0.62, shape: 'spark' });
    this._wake();
  }

  playFusion3d(cx, cy, materialPoints = []) {
    if (prefersReducedMotion()) return;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#e879f9');
    this.effects.push({ type: 'fusionHelix', cx, cy, age: 0, life: 1.05 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 92, color: '#e879f9', age: -0.35, life: 0.68 });
    this._spawnBurst3d(cx, cy, 32, '#e879f9', { speed: 240, size: 3.6, life: 0.88 });
    this._spawnBurst3d(cx, cy, 18, '#ffffff', { speed: 190, size: 2.6, life: 0.72, shape: 'spark' });
    this._wake();
  }

  playSynchro3d(cx, cy, materialPoints = []) {
    if (prefersReducedMotion()) return;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#4ade80');
    this.effects.push({ type: 'synchroRings', cx, cy, age: 0, life: 1.05 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 92, color: '#4ade80', age: -0.32, life: 0.68 });
    this._spawnBurst3d(cx, cy, 30, '#86efac', { speed: 250, size: 3.4, life: 0.86 });
    this._spawnBurst3d(cx, cy, 18, '#ffffff', { speed: 210, size: 2.6, life: 0.74, shape: 'spark' });
    this._wake();
  }

  playXyz3d(cx, cy, materialPoints = []) {
    if (prefersReducedMotion()) return;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#fbbf24');
    this.effects.push({ type: 'xyzGalaxy', cx, cy, age: 0, life: 1.12 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 96, color: '#fbbf24', age: -0.4, life: 0.7 });
    this._spawnBurst3d(cx, cy, 34, '#fbbf24', { speed: 260, size: 3.6, life: 0.92 });
    this._spawnBurst3d(cx, cy, 18, '#a78bfa', { speed: 200, size: 3.0, life: 0.8 });
    this._wake();
  }

  playLink3d(cx, cy, materialPoints = []) {
    if (prefersReducedMotion()) return;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#38bdf8');
    this.effects.push({ type: 'linkCircuit', cx, cy, age: 0, life: 0.96 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 88, color: '#38bdf8', age: -0.26, life: 0.64 });
    this._spawnBurst3d(cx, cy, 28, '#38bdf8', { speed: 240, size: 3.2, life: 0.82, shape: 'spark' });
    this._spawnBurst3d(cx, cy, 14, '#facc15', { speed: 180, size: 3.0, life: 0.72 });
    this._wake();
  }

  playRitual3d(cx, cy, materialPoints = []) {
    if (prefersReducedMotion()) return;
    this._spawnMaterialTrails(materialPoints, cx, cy, '#60a5fa');
    this.effects.push({ type: 'ritualSigil', cx, cy, age: 0, life: 1.05 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 88, color: '#60a5fa', age: -0.3, life: 0.66 });
    this._spawnBurst3d(cx, cy, 28, '#60a5fa', { speed: 210, size: 3.6, life: 0.86 });
    this._wake();
  }

  playTribute3d(materialPoints = [], cx, cy, color = '#facc15') {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) return;
    this._spawnMaterialTrails(materialPoints, cx, cy, color);
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 86, color, age: 0, life: 0.78 });
    this.effects.push({ type: 'slamRing', cx, cy, maxR: 56, color: '#ffffff', age: -0.08, life: 0.56 });
    this._spawnBurst3d(cx, cy, 24, color, { speed: 220, size: 3.4, life: 0.76, shape: 'spark' });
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

  playAttackBeam3d(x1, y1, x2, y2, isDirect = false) {
    if (prefersReducedMotion()) return;
    if (!Number.isFinite(x1) || !Number.isFinite(y1) || !Number.isFinite(x2) || !Number.isFinite(y2)) return;
    this.effects.push({ type: 'attackBeam', x1, y1, x2, y2, isDirect, age: 0, life: 0.28 });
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
