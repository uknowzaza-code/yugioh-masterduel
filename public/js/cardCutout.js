/**
 * @fileoverview Client-side Background Cutout & Hologram Stand-Up Art Pipeline
 * แยกพื้นหลังภาพการ์ดออกด้วย Edge-Seeded Flood-Fill + Alpha Feathering
 * เพื่อให้ภาพมอนสเตอร์ลอยเด่นแบบ Duel Links Hologram โดยไม่ติดขอบสี่เหลี่ยม
 */

import { getCardArtUrl, getSameOriginCardArtUrl } from './cardArt.js';

const MAX_CUTOUT_CACHE_ENTRIES = 96;
const MAX_CUTOUT_DIMENSION = 320;
const MAX_BOSS_CUTOUT_CACHE_ENTRIES = 32;
const MAX_BOSS_CUTOUT_DIMENSION = 512;
const IMAGE_LOAD_TIMEOUT_MS = 8000;

const cutoutCache = new Map();
const cutoutInFlight = new Map();
const bossCutoutCache = new Map();
const bossCutoutInFlight = new Map();

function clamp01(v) {
  return v < 0 ? 0 : (v > 1 ? 1 : v);
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function colorDistance(r1, g1, b1, r2, g2, b2) {
  const rMean = (r1 + r2) * 0.5;
  const dr = r1 - r2;
  const dg = g1 - g2;
  const db = b1 - b2;
  return Math.sqrt(
    (2 + rMean / 256) * dr * dr +
    4 * dg * dg +
    (2 + (255 - rMean) / 256) * db * db
  );
}

function extractPerimeterSeeds(rgba, width, height) {
  const buckets = new Map();
  const addSample = (x, y) => {
    const idx = (y * width + x) * 4;
    if (rgba[idx + 3] < 128) return;
    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const key = ((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { count: 0, sumR: 0, sumG: 0, sumB: 0 };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    bucket.sumR += r;
    bucket.sumG += g;
    bucket.sumB += b;
  };

  // Top edge (and second row when tall enough for better noise immunity)
  const topRows = height > 4 ? 2 : 1;
  for (let y = 0; y < topRows; y++) {
    for (let x = 0; x < width; x++) {
      addSample(x, y);
    }
  }

  // Left and right edges down to 85% height (excluding bottom-center where monster stands)
  const sideLimit = Math.max(1, Math.floor(height * 0.85));
  for (let y = topRows; y < sideLimit; y++) {
    addSample(0, y);
    if (width > 1) addSample(width - 1, y);
  }

  // Bottom corners only
  const cornerW = Math.max(1, Math.floor(width * 0.14));
  const bottomY = height - 1;
  for (let x = 0; x < cornerW; x++) {
    addSample(x, bottomY);
    addSample(width - 1 - x, bottomY);
  }

  const sorted = Array.from(buckets.values()).sort((a, b) => b.count - a.count);
  const seeds = [];
  for (const bucket of sorted) {
    const r = Math.round(bucket.sumR / bucket.count);
    const g = Math.round(bucket.sumG / bucket.count);
    const b = Math.round(bucket.sumB / bucket.count);
    const tooClose = seeds.some((s) => colorDistance(r, g, b, s.r, s.g, s.b) < 26);
    if (!tooClose) {
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      seeds.push({ r, g, b, chroma });
      if (seeds.length >= 4) break;
    }
  }

  if (seeds.length === 0) {
    const r = rgba[0] ?? 0;
    const g = rgba[1] ?? 0;
    const b = rgba[2] ?? 0;
    seeds.push({ r, g, b, chroma: Math.max(r, g, b) - Math.min(r, g, b) });
  }
  return seeds;
}

function findNearestSeedDistance(r, g, b, seeds) {
  let minDist = Infinity;
  let nearestSeed = seeds[0];
  for (let i = 0; i < seeds.length; i++) {
    const s = seeds[i];
    const d = colorDistance(r, g, b, s.r, s.g, s.b);
    if (d < minDist) {
      minDist = d;
      nearestSeed = s;
    }
  }
  return { dist: minDist, seed: nearestSeed };
}

function applySoftArchVignette(out, sourceRgba, width, height) {
  let removedPixels = 0;
  const bottomStart = height * 0.92;
  const bottomSpan = Math.max(1, height - bottomStart);

  for (let y = 0; y < height; y++) {
    const ny = ((y + 0.5) / height) * 2 - 1;
    const dy = (ny - 0.08) / 0.96;
    const bottomFactor = y >= bottomStart
      ? 0.22 + 0.78 * smoothstep(0, 1, (height - 1 - y) / bottomSpan)
      : 1;

    for (let x = 0; x < width; x++) {
      const nx = ((x + 0.5) / width) * 2 - 1;
      const dx = nx / 0.92;
      const dist = Math.sqrt(dx * dx + dy * dy);
      const archFactor = 1 - smoothstep(0.76, 1.12, dist);
      const alphaIdx = (y * width + x) * 4 + 3;
      const origAlpha = sourceRgba[alphaIdx];
      const nextAlpha = Math.round(origAlpha * archFactor * bottomFactor);
      out[alphaIdx] = nextAlpha;
      if (nextAlpha === 0) removedPixels += 1;
    }
  }
  return removedPixels;
}

/**
 * ตัดพื้นหลังของภาพ RGBA แบบ Pure DOM-Free (Edge-Seeded BFS + Alpha Feathering + Safety Guard)
 * @param {Uint8ClampedArray} rgba
 * @param {number} width
 * @param {number} height
 * @param {object} [options]
 * @returns {{ data: Uint8ClampedArray, rgba: Uint8ClampedArray, foregroundRatio: number, removedPixels: number }}
 */
export function removeCardBackgroundRgba(rgba, width, height, options = {}) {
  const w = Number.isInteger(width) ? width : 0;
  const h = Number.isInteger(height) ? height : 0;
  const expectedLen = w * h * 4;
  if (!rgba || typeof rgba.length !== 'number' || w <= 0 || h <= 0 || rgba.length < expectedLen) {
    const empty = new Uint8ClampedArray(0);
    return { data: empty, rgba: empty, foregroundRatio: 0, removedPixels: 0 };
  }

  const seedThreshold = typeof options.seedThreshold === 'number' ? options.seedThreshold : 74;
  const neighborThreshold = typeof options.neighborThreshold === 'number' ? options.neighborThreshold : 36;
  const totalPixels = w * h;
  const out = new Uint8ClampedArray(rgba.subarray(0, expectedLen));

  const seeds = extractPerimeterSeeds(out, w, h);
  const visited = new Uint8Array(totalPixels);
  const removed = new Uint8Array(totalPixels);
  const queue = new Int32Array(totalPixels);
  let head = 0;
  let tail = 0;

  const trySeedAt = (x, y) => {
    const pIdx = y * w + x;
    if (visited[pIdx]) return;
    visited[pIdx] = 1;
    const o = pIdx * 4;
    if (out[o + 3] < 32) {
      removed[pIdx] = 1;
      queue[tail++] = pIdx;
      return;
    }
    const { dist } = findNearestSeedDistance(out[o], out[o + 1], out[o + 2], seeds);
    if (dist <= seedThreshold * 1.15) {
      removed[pIdx] = 1;
      queue[tail++] = pIdx;
    }
  };

  for (let x = 0; x < w; x++) {
    trySeedAt(x, 0);
  }
  for (let y = 1; y < h; y++) {
    trySeedAt(0, y);
    if (w > 1) trySeedAt(w - 1, y);
  }
  const cornerW = Math.max(1, Math.floor(w * 0.12));
  for (let x = 0; x < cornerW; x++) {
    trySeedAt(x, h - 1);
    trySeedAt(w - 1 - x, h - 1);
  }

  const dx4 = [1, -1, 0, 0];
  const dy4 = [0, 0, 1, -1];

  while (head < tail) {
    const pIdx = queue[head++];
    const px = pIdx % w;
    const py = (pIdx - px) / w;
    const po = pIdx * 4;
    const pr = out[po];
    const pg = out[po + 1];
    const pb = out[po + 2];

    for (let dir = 0; dir < 4; dir++) {
      const nx = px + dx4[dir];
      const ny = py + dy4[dir];
      if (nx < 0 || nx >= w || ny < 0 || ny >= h) continue;
      const nIdx = ny * w + nx;
      if (visited[nIdx]) continue;
      visited[nIdx] = 1;

      const no = nIdx * 4;
      const na = out[no + 3];
      if (na < 32) {
        removed[nIdx] = 1;
        queue[tail++] = nIdx;
        continue;
      }

      const nr = out[no];
      const ng = out[no + 1];
      const nb = out[no + 2];
      const { dist: dSeed, seed } = findNearestSeedDistance(nr, ng, nb, seeds);

      // Protect vivid central foreground pixels against background color bleed
      const normX = (nx + 0.5) / w;
      const normY = (ny + 0.5) / h;
      const inCenterZone = normX >= 0.16 && normX <= 0.84 && normY >= 0.12 && normY <= 0.92;
      const chroma = Math.max(nr, ng, nb) - Math.min(nr, ng, nb);
      if (inCenterZone && chroma >= 70 && seed.chroma < 40 && dSeed > seedThreshold * 0.65) {
        continue;
      }

      const dNeighbor = colorDistance(pr, pg, pb, nr, ng, nb);
      if (dSeed <= seedThreshold || (dNeighbor <= neighborThreshold && dSeed <= seedThreshold * 1.45)) {
        removed[nIdx] = 1;
        queue[tail++] = nIdx;
      }
    }
  }

  let removedCount = 0;
  for (let i = 0; i < totalPixels; i++) {
    if (removed[i]) removedCount += 1;
  }

  const foregroundRatio = (totalPixels - removedCount) / totalPixels;

  // Safety guard for uniform solid or near-full-foreground cards
  if (foregroundRatio < 0.08 || foregroundRatio > 0.96) {
    const vignetteRemoved = applySoftArchVignette(out, rgba, w, h);
    const safeRatio = (totalPixels - vignetteRemoved) / totalPixels;
    return {
      data: out,
      rgba: out,
      foregroundRatio: safeRatio,
      removedPixels: vignetteRemoved
    };
  }

  // Zero out removed background pixels
  for (let i = 0; i < totalPixels; i++) {
    if (removed[i]) {
      out[i * 4 + 3] = 0;
    }
  }

  // Soft 1px-2px alpha feathering along foreground boundary pixels adjacent to removed background
  const edgeDist = new Uint8Array(totalPixels);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (removed[idx]) continue;
      let touchesBg = false;
      for (let dir = 0; dir < 4; dir++) {
        const nx = x + dx4[dir];
        const ny = y + dy4[dir];
        if (nx >= 0 && nx < w && ny >= 0 && ny < h && removed[ny * w + nx]) {
          touchesBg = true;
          break;
        }
      }
      if (touchesBg) edgeDist[idx] = 1;
    }
  }

  const useTwoPxFeather = w >= 64 && h >= 64;
  if (useTwoPxFeather) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (removed[idx] || edgeDist[idx] === 1) continue;
        for (let dir = 0; dir < 4; dir++) {
          const nx = x + dx4[dir];
          const ny = y + dy4[dir];
          if (nx >= 0 && nx < w && ny >= 0 && ny < h && edgeDist[ny * w + nx] === 1) {
            edgeDist[idx] = 2;
            break;
          }
        }
      }
    }
  }

  const bottomStart = h * 0.92;
  const bottomSpan = Math.max(1, h - bottomStart);
  for (let y = 0; y < h; y++) {
    const pedestalFade = y >= bottomStart
      ? 0.25 + 0.75 * smoothstep(0, 1, (h - 1 - y) / bottomSpan)
      : 1;

    for (let x = 0; x < w; x++) {
      const idx = y * w + x;
      if (removed[idx]) continue;
      const feather = edgeDist[idx] === 1 ? 0.45 : (edgeDist[idx] === 2 ? 0.82 : 1);
      if (feather < 1 || pedestalFade < 1) {
        const alphaIdx = idx * 4 + 3;
        out[alphaIdx] = Math.round(out[alphaIdx] * feather * pedestalFade);
      }
    }
  }

  return {
    data: out,
    rgba: out,
    foregroundRatio,
    removedPixels: removedCount
  };
}

function getCachedEntry(cache, passcode) {
  const value = cache.get(passcode);
  if (!value) return null;
  cache.delete(passcode);
  cache.set(passcode, value);
  return value;
}

function setCachedEntry(cache, maxEntries, passcode, dataUrl) {
  if (cache.has(passcode)) {
    cache.delete(passcode);
  } else if (cache.size >= maxEntries) {
    const oldestKey = cache.keys().next().value;
    if (oldestKey !== undefined) {
      cache.delete(oldestKey);
    }
  }
  cache.set(passcode, dataUrl);
}

function loadSameOriginImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error('Image load timeout'));
    }, IMAGE_LOAD_TIMEOUT_MS);

    img.onload = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(img);
    };
    img.onerror = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error('Image load failed'));
    };
    img.decoding = 'async';
    img.src = url;
  });
}

async function generateCutoutDataUrlForPasscode(
  sameOriginUrl,
  passcode,
  {
    maxDimension = MAX_CUTOUT_DIMENSION,
    cache = cutoutCache,
    inFlight = cutoutInFlight,
    maxCacheEntries = MAX_CUTOUT_CACHE_ENTRIES
  } = {}
) {
  const cached = getCachedEntry(cache, passcode);
  if (cached) return cached;

  let pending = inFlight.get(passcode);
  if (!pending) {
    pending = (async () => {
      const img = await loadSameOriginImage(sameOriginUrl);
      const srcW = img.naturalWidth || img.width || 0;
      const srcH = img.naturalHeight || img.height || 0;
      if (srcW <= 0 || srcH <= 0) return null;

      const scale = Math.min(1, maxDimension / Math.max(srcW, srcH));
      const targetW = Math.max(1, Math.round(srcW * scale));
      const targetH = Math.max(1, Math.round(srcH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;

      ctx.drawImage(img, 0, 0, targetW, targetH);
      const imageData = ctx.getImageData(0, 0, targetW, targetH);
      const processed = removeCardBackgroundRgba(imageData.data, targetW, targetH);
      imageData.data.set(processed.data);
      ctx.putImageData(imageData, 0, 0);

      const dataUrl = canvas.toDataURL('image/png');
      if (dataUrl) {
        setCachedEntry(cache, maxCacheEntries, passcode, dataUrl);
      }
      return dataUrl || null;
    })().finally(() => {
      inFlight.delete(passcode);
    });
    inFlight.set(passcode, pending);
  }

  return pending;
}

/**
 * สร้าง PNG Data URL ที่ตัดพื้นหลังแล้วสำหรับแสดงโฮโลแกรม 3D (Fallback อย่างปลอดภัยเมื่อออฟไลน์)
 * @param {object} card
 * @param {string|null} [fallbackUrl=null]
 * @returns {Promise<string>}
 */
export async function getCutoutArtDataUrl(card, fallbackUrl = null) {
  const resolveFallback = () => fallbackUrl || getCardArtUrl(card) || '';
  try {
    const sameOriginUrl = getSameOriginCardArtUrl(card);
    if (!sameOriginUrl) {
      return resolveFallback();
    }
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return resolveFallback();
    }
    const passcode = sameOriginUrl.slice('/api/card-art/'.length);
    const dataUrl = await generateCutoutDataUrlForPasscode(sameOriginUrl, passcode);
    return dataUrl || resolveFallback();
  } catch {
    return resolveFallback();
  }
}

/**
 * Synchronous lookup for a pre-warmed 512px (or 320px fallback) transparent boss cutout.
 * Returns null if not yet cached so callers can fall back immediately and swap seamlessly.
 * @param {object} card
 * @returns {string|null}
 */
export function getCachedBossCutoutUrl(card) {
  try {
    const sameOriginUrl = getSameOriginCardArtUrl(card);
    if (!sameOriginUrl) return null;
    const passcode = sameOriginUrl.slice('/api/card-art/'.length);
    return getCachedEntry(bossCutoutCache, passcode) || getCachedEntry(cutoutCache, passcode) || null;
  } catch {
    return null;
  }
}

/**
 * Generate a sharper 512px transparent cutout PNG specifically for Full-Stage Boss Cut-Ins.
 * Falls back cleanly to standard card art when offline or outside a browser environment.
 * @param {object} card
 * @param {string|null} [fallbackUrl=null]
 * @returns {Promise<string>}
 */
export async function getBossCutoutArtDataUrl(card, fallbackUrl = null) {
  const resolveFallback = () => fallbackUrl || getCardArtUrl(card) || '';
  try {
    const sameOriginUrl = getSameOriginCardArtUrl(card);
    if (!sameOriginUrl) {
      return resolveFallback();
    }
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      return resolveFallback();
    }
    const passcode = sameOriginUrl.slice('/api/card-art/'.length);
    const dataUrl = await generateCutoutDataUrlForPasscode(sameOriginUrl, passcode, {
      maxDimension: MAX_BOSS_CUTOUT_DIMENSION,
      cache: bossCutoutCache,
      inFlight: bossCutoutInFlight,
      maxCacheEntries: MAX_BOSS_CUTOUT_CACHE_ENTRIES
    });
    return dataUrl || resolveFallback();
  } catch {
    return resolveFallback();
  }
}

/**
 * Silently pre-warms high-resolution 512px cutouts for active decks' Boss & Ace cards
 * during idle slices at duel start so the very first Boss Cut-In bursts with zero pop-in.
 * @param {Array<object>} cards
 * @param {{ maxCount?: number }} [opts]
 */
export function prewarmBossCutouts(cards, { maxCount = 6 } = {}) {
  if (!Array.isArray(cards) || cards.length === 0) return;
  if (typeof document === 'undefined' || typeof Image === 'undefined') return;

  const seenPasscodes = new Set();
  const queue = [];
  for (const card of cards) {
    if (!card) continue;
    const sameOriginUrl = getSameOriginCardArtUrl(card);
    if (!sameOriginUrl) continue;
    const passcode = sameOriginUrl.slice('/api/card-art/'.length);
    if (!passcode || seenPasscodes.has(passcode)) continue;
    seenPasscodes.add(passcode);
    if (bossCutoutCache.has(passcode)) continue;
    queue.push(card);
    if (queue.length >= maxCount) break;
  }
  if (queue.length === 0) return;

  const scheduleNext = (idx) => {
    if (idx >= queue.length) return;
    const run = () => {
      getBossCutoutArtDataUrl(queue[idx]).catch(() => {}).finally(() => {
        if (idx + 1 < queue.length) {
          setTimeout(() => scheduleNext(idx + 1), 90);
        }
      });
    };
    if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(run, { timeout: 1400 });
    } else {
      setTimeout(run, 120);
    }
  };

  setTimeout(() => scheduleNext(0), 220);
}
