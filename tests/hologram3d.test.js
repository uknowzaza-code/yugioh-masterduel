import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('server.js and cardArt.js enforce same-origin card-art proxy contract', async () => {
  const serverJs = fs.readFileSync('server.js', 'utf8');
  assert.ok(serverJs.includes('/api/card-art/'), 'server.js must define /api/card-art/ route');
  assert.match(serverJs, /\^\\d\{4,10\}\$/, 'server.js must validate numeric passcode with /^\\d{4,10}$/');
  assert.ok(serverJs.includes('images.ygoprodeck.com'), 'server.js must pin fixed images.ygoprodeck.com origin');
  assert.ok(serverJs.includes('cards_cropped'), 'server.js must support cards_cropped primary path');
  assert.ok(serverJs.includes('/images/cards/'), 'server.js must support /images/cards/ fallback path');
  assert.ok(serverJs.includes('AbortController'), 'server.js must enforce timeout via AbortController');
  assert.ok(serverJs.includes('image/'), 'server.js must verify image/ content-type');
  assert.match(
    serverJs,
    /(?:cardArt|artProxy|card_art)[A-Za-z0-9_]*Cache[\s\S]*?(?:\.size\s*(?:>=|>)|MAX_)[\s\S]*?\.delete\(/i,
    'server.js card-art cache must enforce a bounded cap'
  );

  const { getSameOriginCardArtUrl } = await import('../public/js/cardArt.js');
  assert.equal(typeof getSameOriginCardArtUrl, 'function');
  assert.equal(getSameOriginCardArtUrl({ passcode: 89631139 }), '/api/card-art/89631139');
  assert.equal(getSameOriginCardArtUrl({ passcode: '../etc/passwd' }), null);
  assert.equal(getSameOriginCardArtUrl({}), null);
  assert.equal(getSameOriginCardArtUrl(null), null);
});

test('cardCutout.js removeCardBackgroundRgba strips uniform studio background while preserving central monster and handles solid fallback', async () => {
  const { removeCardBackgroundRgba, getCutoutArtDataUrl } = await import('../public/js/cardCutout.js');
  assert.equal(typeof removeCardBackgroundRgba, 'function');
  assert.equal(typeof getCutoutArtDataUrl, 'function');

  // 1. Synthetic 32x32 RGBA buffer: light-blue/white background (235, 240, 250, 255)
  //    with vivid crimson monster sprite in center (x=10..21, y=8..28, 220, 40, 30, 255)
  const w = 32;
  const h = 32;
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const idx = (y * w + x) * 4;
      const inSprite = x >= 10 && x <= 21 && y >= 8 && y <= 28;
      if (inSprite) {
        rgba[idx] = 220;
        rgba[idx + 1] = 40;
        rgba[idx + 2] = 30;
        rgba[idx + 3] = 255;
      } else {
        rgba[idx] = 235;
        rgba[idx + 1] = 240;
        rgba[idx + 2] = 250;
        rgba[idx + 3] = 255;
      }
    }
  }

  const res = removeCardBackgroundRgba(rgba, w, h);
  const out = res?.data || res?.rgba || rgba;
  assert.ok(res && res.removedPixels > 0, 'removedPixels must be > 0 for clear background');
  assert.equal(out[3], 0, 'top-left corner (0,0) must be transparent');
  assert.equal(out[(w - 1) * 4 + 3], 0, 'top-right corner (31,0) must be transparent');
  const centerAlpha = out[(16 * w + 16) * 4 + 3];
  assert.ok(centerAlpha >= 200, `central monster pixel (16,16) must remain opaque (got ${centerAlpha})`);

  // 2. Uniform solid 32x32 buffer: safe fallback preserves central sprite and fades top corners
  const solid = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    solid[i * 4] = 180;
    solid[i * 4 + 1] = 120;
    solid[i * 4 + 2] = 80;
    solid[i * 4 + 3] = 255;
  }

  const solidRes = removeCardBackgroundRgba(solid, w, h);
  const solidOut = solidRes?.data || solidRes?.rgba || solid;
  const solidCenterAlpha = solidOut[(16 * w + 16) * 4 + 3];
  const solidTopLeftAlpha = solidOut[3];
  const solidTopRightAlpha = solidOut[(w - 1) * 4 + 3];
  assert.ok(solidCenterAlpha >= 180, `fallback must keep center (16,16) >= 180 (got ${solidCenterAlpha})`);
  assert.ok(solidTopLeftAlpha < 200, `fallback must fade top-left corner < 200 (got ${solidTopLeftAlpha})`);
  assert.ok(solidTopRightAlpha < 200, `fallback must fade top-right corner < 200 (got ${solidTopRightAlpha})`);
});

test('index.html, styles.css, and app.js satisfy 3D extruded cuboid piles, orb pedestal, and Duel Links cutout stand-up contracts', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  const css = fs.readFileSync('public/css/styles.css', 'utf8');
  const appJs = fs.readFileSync('public/js/app.js', 'utf8');

  // Strict CSS invariants preserved
  assert.equal(/backdrop-filter\s*:/i.test(css), false, 'backdrop-filter must remain absent');
  assert.equal(/transition\s*:\s*all\b/i.test(css), false, 'transition: all must remain absent');

  // HTML extruded pile walls/faces across Deck/Extra/GY/Banished (>= 8 piles) and orb pedestal
  const pileWallsMatches = html.match(/class="[^"]*\bpile-3d-walls\b[^"]*"/g) || [];
  assert.ok(pileWallsMatches.length >= 8, `Expected >= 8 .pile-3d-walls elements, found ${pileWallsMatches.length}`);
  assert.ok(html.includes('pile-3d-face'), 'index.html must include .pile-3d-face inside extruded piles');
  assert.match(html, /class="phase-orb-stack"[\s\S]*?class="[^"]*\borb-3d-pedestal\b[^"]*"/);

  // CSS 3D cuboid walls, faces using var(--pile-z, pedestal, and borderless drop-shadow standup holo
  assert.match(css, /\.pile-3d-walls\s*\{[\s\S]*?pointer-events:\s*none\s*;/);
  for (const faceCls of ['.pile-3d-front', '.pile-3d-back', '.pile-3d-left', '.pile-3d-right']) {
    assert.ok(css.includes(faceCls), `styles.css must define ${faceCls}`);
  }
  assert.match(css, /\.pile-3d-(?:front|back|left|right)[\s\S]*?var\(--pile-z/);
  assert.ok(css.includes('.orb-3d-pedestal'), 'styles.css must define .orb-3d-pedestal');

  const standupHoloMatch = css.match(/(?:^|\n)\s*\.card-3d-standup-holo\s*\{([^}]*)\}/);
  assert.ok(standupHoloMatch, 'styles.css must define .card-3d-standup-holo');
  assert.equal(
    /\bborder\s*:\s*[1-9]/i.test(standupHoloMatch[1]),
    false,
    '.card-3d-standup-holo must remove rectangular card box border'
  );
  assert.match(
    css,
    /\.card-3d-standup-art[\s\S]*?filter\s*:[^;]*drop-shadow\(/,
    '.card-3d-standup-art must use drop-shadow holographic rim'
  );

  // app.js cutout integration, volumetric multi-plane stand-up markup, and existing .duel-card:not(.face-down) invariant
  assert.match(appJs, /import\s*\{[^}]*\bgetCutoutArtDataUrl\b[^}]*\}\s*from\s*['"]\.\/cardCutout\.js['"]/);
  assert.ok(appJs.includes('is-cutout-ready'), 'app.js must upgrade .card-3d-standup-art with is-cutout-ready');
  assert.ok(appJs.includes('.duel-card:not(.face-down)'), 'app.js must keep .duel-card:not(.face-down) intact');
  assert.ok(appJs.includes('card-3d-standup-emitter'), 'app.js must render .card-3d-standup-emitter');
  assert.ok(appJs.includes('card-3d-standup-beam'), 'app.js must render .card-3d-standup-beam');
  assert.ok(appJs.includes('card-3d-standup-figure'), 'app.js must render .card-3d-standup-figure');
  assert.ok(appJs.includes('card-3d-standup-depth-back'), 'app.js must render .card-3d-standup-depth-back');
  assert.ok(appJs.includes('card-3d-standup-depth-mid'), 'app.js must render .card-3d-standup-depth-mid');
  assert.ok(css.includes('.card-3d-standup-emitter'), 'styles.css must style .card-3d-standup-emitter');
  assert.ok(css.includes('.card-3d-standup-beam'), 'styles.css must style .card-3d-standup-beam');
  assert.ok(css.includes('.card-3d-standup-depth-back'), 'styles.css must style .card-3d-standup-depth-back');
  assert.ok(css.includes('.card-3d-standup-depth-mid'), 'styles.css must style .card-3d-standup-depth-mid');
  assert.match(css, /\.card-3d-standup-badge-row\s*\{[\s\S]*?translateZ\(/, '.card-3d-standup-badge-row must float in 3D Z-space');
  assert.ok(css.includes('--zone-col-gap'), 'styles.css must define --zone-col-gap for non-overlapping 3D standup cards');
  assert.match(css, /\.five-zones-grid\s*\{[\s\S]*?column-gap:\s*var\(--zone-col-gap/, '.five-zones-grid must apply column-gap: var(--zone-col-gap)');
});
