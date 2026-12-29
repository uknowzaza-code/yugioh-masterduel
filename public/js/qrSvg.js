/**
 * @fileoverview Self-contained offline ISO/IEC 18004 QR Code SVG generator.
 * Byte mode, Error Correction Level L, Versions 1..6 (up to 134 UTF-8 bytes), Mask 0.
 * Zero external requests - guarantees LAN / Room Share QR codes never render blank.
 */

const VERSION_SPECS = [
  null,
  { size: 21, totalData: 19, ecCount: 7, align: [] },
  { size: 25, totalData: 34, ecCount: 10, align: [6, 18] },
  { size: 29, totalData: 55, ecCount: 15, align: [6, 22] },
  { size: 33, totalData: 80, ecCount: 20, align: [6, 26] },
  { size: 37, totalData: 108, ecCount: 26, align: [6, 30] },
  { size: 41, totalData: 136, ecCount: 18, align: [6, 34], blocks: 2 }
];

// GF(256) log/exp tables with primitive polynomial 0x11d
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) GF_EXP[i] = GF_EXP[i - 255];
})();

function gfMul(a, b) {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree) {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const factor = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], factor);
    }
    poly = next;
  }
  return poly;
}

function rsComputeEc(data, ecCount) {
  const gen = rsGeneratorPoly(ecCount);
  const rem = new Uint8Array(data.length + ecCount);
  rem.set(data);
  for (let i = 0; i < data.length; i++) {
    const coef = rem[i];
    if (coef !== 0) {
      for (let j = 0; j < gen.length; j++) {
        rem[i + j] ^= gfMul(gen[j], coef);
      }
    }
  }
  return rem.slice(data.length);
}

function pickVersion(byteLength) {
  for (let v = 1; v < VERSION_SPECS.length; v++) {
    const maxBytes = VERSION_SPECS[v].totalData - 2; // 4-bit mode + 8-bit len + 4-bit terminator
    if (byteLength <= maxBytes) return v;
  }
  return 0;
}

function encodeDataCodewords(bytes, spec) {
  const bits = [];
  const pushBits = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  pushBits(0b0100, 4); // Byte mode
  pushBits(bytes.length, 8);
  for (const b of bytes) pushBits(b, 8);
  const maxBits = spec.totalData * 8;
  const term = Math.min(4, maxBits - bits.length);
  pushBits(0, term);
  while (bits.length % 8 !== 0) bits.push(0);

  const data = new Uint8Array(spec.totalData);
  for (let i = 0; i < bits.length / 8; i++) {
    let v = 0;
    for (let j = 0; j < 8; j++) v = (v << 1) | bits[i * 8 + j];
    data[i] = v;
  }
  const padBytes = [0xec, 0x11];
  for (let i = bits.length / 8, p = 0; i < spec.totalData; i++, p++) {
    data[i] = padBytes[p & 1];
  }
  return data;
}

function buildFinalCodewords(data, spec) {
  const blocks = spec.blocks || 1;
  if (blocks === 1) {
    const ec = rsComputeEc(data, spec.ecCount);
    const out = new Uint8Array(data.length + ec.length);
    out.set(data, 0);
    out.set(ec, data.length);
    return out;
  }
  const dataPerBlock = Math.floor(data.length / blocks);
  const dBlocks = [];
  const eBlocks = [];
  for (let b = 0; b < blocks; b++) {
    const slice = data.slice(b * dataPerBlock, (b + 1) * dataPerBlock);
    dBlocks.push(slice);
    eBlocks.push(rsComputeEc(slice, spec.ecCount));
  }
  const out = [];
  for (let i = 0; i < dataPerBlock; i++) {
    for (let b = 0; b < blocks; b++) out.push(dBlocks[b][i]);
  }
  for (let i = 0; i < spec.ecCount; i++) {
    for (let b = 0; b < blocks; b++) out.push(eBlocks[b][i]);
  }
  return new Uint8Array(out);
}

function createMatrix(size) {
  return Array.from({ length: size }, () => new Int8Array(size).fill(-1));
}

function setModule(matrix, reserved, r, c, val) {
  if (r < 0 || c < 0 || r >= matrix.length || c >= matrix.length) return;
  matrix[r][c] = val ? 1 : 0;
  reserved[r][c] = 1;
}

function drawFinder(matrix, reserved, top, left) {
  for (let r = -1; r <= 7; r++) {
    for (let c = -1; c <= 7; c++) {
      const rr = top + r;
      const cc = left + c;
      if (rr < 0 || cc < 0 || rr >= matrix.length || cc >= matrix.length) continue;
      const inOuter = r >= 0 && r <= 6 && c >= 0 && c <= 6;
      const inBorder = inOuter && (r === 0 || r === 6 || c === 0 || c === 6);
      const inCenter = r >= 2 && r <= 4 && c >= 2 && c <= 4;
      setModule(matrix, reserved, rr, cc, inBorder || inCenter);
    }
  }
}

function drawAlignment(matrix, reserved, centerR, centerC) {
  for (let r = -2; r <= 2; r++) {
    for (let c = -2; c <= 2; c++) {
      const dist = Math.max(Math.abs(r), Math.abs(c));
      setModule(matrix, reserved, centerR + r, centerC + c, dist !== 1);
    }
  }
}

function reserveFormatBits(matrix, reserved, size) {
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      if (!reserved[8][i]) setModule(matrix, reserved, 8, i, 0);
      if (!reserved[i][8]) setModule(matrix, reserved, i, 8, 0);
    }
  }
  for (let i = 0; i < 8; i++) {
    setModule(matrix, reserved, 8, size - 1 - i, 0);
    if (i < 7) setModule(matrix, reserved, size - 1 - i, 8, 0);
  }
  // Dark module
  setModule(matrix, reserved, size - 8, 8, 1);
}

// BCH(15,5) format bits for Level L (01) + Mask 0 (000) -> 0b111011111000100
const FORMAT_L_MASK0 = 0b111011111000100;

function writeFormatBits(matrix, size) {
  for (let i = 0; i < 15; i++) {
    const bit = (FORMAT_L_MASK0 >> i) & 1;
    // Around top-left finder
    if (i < 6) matrix[8][i] = bit;
    else if (i < 8) matrix[8][i + 1] = bit;
    else if (i === 8) matrix[7][8] = bit;
    else matrix[14 - i][8] = bit;

    // Split across top-right & bottom-left
    if (i < 8) matrix[size - 1 - i][8] = bit;
    else matrix[8][size - 15 + i] = bit;
  }
}

function placeDataBits(matrix, reserved, codewords) {
  const size = matrix.length;
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  let upward = true;

  for (let col = size - 1; col >= 1; col -= 2) {
    if (col === 6) col--; // Skip vertical timing column
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (let dc = 0; dc < 2; dc++) {
        const c = col - dc;
        if (reserved[r][c]) continue;
        let bit = 0;
        if (bitIdx < totalBits) {
          bit = (codewords[bitIdx >> 3] >> (7 - (bitIdx & 7))) & 1;
          bitIdx++;
        }
        // Mask 0: (r + c) % 2 === 0
        if ((r + c) % 2 === 0) bit ^= 1;
        matrix[r][c] = bit;
      }
    }
    upward = !upward;
  }
}

/**
 * Generate an inline SVG QR code for a short URL or room link.
 * @param {string} text
 * @param {{ size?: number, fg?: string, bg?: string, quiet?: number, label?: string }} [opts]
 * @returns {string}
 */
export function buildQrSvgMarkup(
  text,
  { size = 112, fg = '#120f0b', bg = '#e7dcc2', quiet = 2, label = 'QR Code' } = {}
) {
  const safeLabel = String(label || 'QR Code').replace(/[<>&"']/g, '');
  const bytes = new TextEncoder().encode(String(text || ''));
  const version = pickVersion(bytes.length);
  if (!version) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="${size}" height="${size}" role="img" aria-label="${safeLabel}"><rect width="100" height="100" rx="6" fill="${bg}"/><text x="50" y="54" text-anchor="middle" font-family="Oxanium,sans-serif" font-size="13" font-weight="700" fill="${fg}">SHARE LINK</text></svg>`;
  }

  const spec = VERSION_SPECS[version];
  const n = spec.size;
  const matrix = createMatrix(n);
  const reserved = createMatrix(n).map((row) => row.fill(0));

  drawFinder(matrix, reserved, 0, 0);
  drawFinder(matrix, reserved, 0, n - 7);
  drawFinder(matrix, reserved, n - 7, 0);

  for (let i = 8; i < n - 8; i++) {
    if (!reserved[6][i]) setModule(matrix, reserved, 6, i, i % 2 === 0);
    if (!reserved[i][6]) setModule(matrix, reserved, i, 6, i % 2 === 0);
  }

  for (const ar of spec.align) {
    for (const ac of spec.align) {
      if ((ar === 6 && ac === 6) || (ar === 6 && ac === n - 7) || (ar === n - 7 && ac === 6)) continue;
      drawAlignment(matrix, reserved, ar, ac);
    }
  }

  reserveFormatBits(matrix, reserved, n);
  const data = encodeDataCodewords(bytes, spec);
  const codewords = buildFinalCodewords(data, spec);
  placeDataBits(matrix, reserved, codewords);
  writeFormatBits(matrix, n);

  const dim = n + quiet * 2;
  const rects = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r][c] === 1) {
        rects.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${dim} ${dim}" width="${size}" height="${size}" shape-rendering="crispEdges" role="img" aria-label="${safeLabel}"><rect width="${dim}" height="${dim}" fill="${bg}"/><path d="${rects.join('')}" fill="${fg}"/></svg>`;
}
