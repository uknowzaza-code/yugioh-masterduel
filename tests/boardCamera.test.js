import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  BOARD_CAMERA_LIMITS,
  BOARD_CAMERA_PRESETS,
  clamp,
  getResponsiveCameraDefaults,
  createBoardCameraState,
  applyPanDelta,
  applyTiltDelta,
  isCameraModified,
  resetCamera,
  updateCameraDefaults
} from '../public/js/boardCameraState.js';
import { I18N_STRINGS } from '../public/js/i18n.js';

test('clamp handles normal ranges, boundary values, NaN, Infinity, and swapped bounds', () => {
  assert.equal(clamp(10, 0, 48), 10);
  assert.equal(clamp(-5, 0, 48), 0);
  assert.equal(clamp(99, 0, 48), 48);
  assert.equal(clamp(Infinity, -35, 35), 35);
  assert.equal(clamp(-Infinity, -35, 35), -35);
  assert.equal(clamp(NaN, -35, 35), 0);
  assert.equal(clamp(NaN, 10, 48), 10);
  assert.equal(clamp('bad', 5, 20), 5);
  assert.equal(clamp(15, 48, 0), 15);
});

test('getResponsiveCameraDefaults matches Desktop, Tablet, and Mobile Portrait breakpoints', () => {
  assert.deepEqual(getResponsiveCameraDefaults(1440), BOARD_CAMERA_PRESETS.desktop);
  assert.deepEqual(getResponsiveCameraDefaults(1024), BOARD_CAMERA_PRESETS.desktop);
  assert.deepEqual(getResponsiveCameraDefaults(1023), BOARD_CAMERA_PRESETS.tablet);
  assert.deepEqual(getResponsiveCameraDefaults(768), BOARD_CAMERA_PRESETS.tablet);
  assert.deepEqual(getResponsiveCameraDefaults(767), BOARD_CAMERA_PRESETS.mobilePortrait);
  assert.deepEqual(getResponsiveCameraDefaults(390), BOARD_CAMERA_PRESETS.mobilePortrait);
  assert.deepEqual(getResponsiveCameraDefaults(NaN), BOARD_CAMERA_PRESETS.desktop);
});

test('createBoardCameraState, applyPanDelta, applyTiltDelta, isCameraModified, and resetCamera work cleanly', () => {
  const initial = createBoardCameraState({ defaultRx: 22, defaultScale: 0.95 });
  assert.equal(initial.tx, 0);
  assert.equal(initial.ty, 0);
  assert.equal(initial.rx, 22);
  assert.equal(initial.ry, 0);
  assert.equal(initial.mode, 'rotate');
  assert.equal(isCameraModified(initial), false);

  // Pan within bounds (immutable)
  const panned = applyPanDelta(initial, 45, -30);
  assert.equal(initial.tx, 0, 'original state must remain unchanged');
  assert.equal(panned.tx, 45);
  assert.equal(panned.ty, -30);
  assert.equal(isCameraModified(panned), true);

  // Pan clamping at both extremes
  const panMax = applyPanDelta(panned, 999, 999);
  assert.equal(panMax.tx, BOARD_CAMERA_LIMITS.PAN_X_MAX);
  assert.equal(panMax.ty, BOARD_CAMERA_LIMITS.PAN_Y_MAX);

  const panMin = applyPanDelta(panned, -999, -999);
  assert.equal(panMin.tx, BOARD_CAMERA_LIMITS.PAN_X_MIN);
  assert.equal(panMin.ty, BOARD_CAMERA_LIMITS.PAN_Y_MIN);

  // Non-finite pan deltas must be ignored safely
  const panNan = applyPanDelta(panned, NaN, Infinity);
  assert.equal(panNan.tx, 45);
  assert.equal(panNan.ty, -30);

  // Tilt / Orbit: drag up (dy < 0) increases rotateX; drag right (dx > 0) increases rotateY
  const tilted = applyTiltDelta(initial, 50, -50);
  assert.ok(tilted.rx > initial.rx, 'dragging up increases tilt rx');
  assert.ok(tilted.ry > 0, 'dragging right orbits ry positive');
  assert.equal(isCameraModified(tilted), true);

  // Tilt / Orbit clamping at limits [0..48] and [-35..35]
  const tiltMax = applyTiltDelta(initial, 1000, -1000);
  assert.equal(tiltMax.rx, BOARD_CAMERA_LIMITS.TILT_X_MAX);
  assert.equal(tiltMax.ry, BOARD_CAMERA_LIMITS.ORBIT_Y_MAX);

  const tiltMin = applyTiltDelta(initial, -1000, 1000);
  assert.equal(tiltMin.rx, BOARD_CAMERA_LIMITS.TILT_X_MIN);
  assert.equal(tiltMin.ry, BOARD_CAMERA_LIMITS.ORBIT_Y_MIN);

  // Non-finite tilt deltas must be ignored safely
  const tiltNan = applyTiltDelta(tilted, NaN, -Infinity);
  assert.equal(tiltNan.rx, tilted.rx);
  assert.equal(tiltNan.ry, tilted.ry);

  // Reset returns to defaults while preserving mode
  const inPanMode = { ...tiltMax, tx: 80, ty: -40, mode: 'pan' };
  const reset = resetCamera(inPanMode);
  assert.equal(reset.tx, 0);
  assert.equal(reset.ty, 0);
  assert.equal(reset.rx, reset.defaultRx);
  assert.equal(reset.ry, 0);
  assert.equal(reset.mode, 'pan', 'resetCamera preserves selected mode');
  assert.equal(isCameraModified(reset), false);
});

test('updateCameraDefaults tracks breakpoint resize when unmodified and preserves custom tilt when modified', () => {
  const desktopDefault = createBoardCameraState(BOARD_CAMERA_PRESETS.desktop);
  const resizedToMobile = updateCameraDefaults(desktopDefault, BOARD_CAMERA_PRESETS.mobilePortrait);
  assert.equal(resizedToMobile.defaultRx, 10);
  assert.equal(resizedToMobile.rx, 10);
  assert.equal(isCameraModified(resizedToMobile), false);

  const customDesktop = applyTiltDelta(desktopDefault, 40, -60);
  assert.equal(isCameraModified(customDesktop), true);
  const resizedCustom = updateCameraDefaults(customDesktop, BOARD_CAMERA_PRESETS.tablet);
  assert.equal(resizedCustom.defaultRx, 16);
  assert.equal(resizedCustom.rx, customDesktop.rx);
  assert.equal(isCameraModified(resizedCustom), true);
});

test('board camera i18n keys exist and are non-empty in both EN and TH', () => {
  const keys = [
    'boardCamModeRotate',
    'boardCamModePan',
    'boardCamModeTitleRotate',
    'boardCamModeTitlePan',
    'boardCamReset',
    'boardCamResetTitle',
    'boardCamAnnounceReset',
    'boardCamAnnounceModeRotate',
    'boardCamAnnounceModePan'
  ];
  for (const lang of ['en', 'th']) {
    for (const k of keys) {
      assert.ok(
        typeof I18N_STRINGS[lang][k] === 'string' && I18N_STRINGS[lang][k].trim().length > 0,
        `Missing ${lang}.${k}`
      );
    }
  }
});

test('CSS, HTML, and app.js satisfy board camera tokenization, cascade, and invariant contracts', () => {
  const css = fs.readFileSync('public/css/styles.css', 'utf8');
  const html = fs.readFileSync('public/index.html', 'utf8');
  const appJs = fs.readFileSync('public/js/app.js', 'utf8');

  // Strict CSS invariants
  assert.equal(/backdrop-filter\s*:/i.test(css), false, 'backdrop-filter is forbidden');
  assert.equal(/transition\s*:\s*all\b/i.test(css), false, 'transition: all is forbidden');

  // CSS custom property tokenization on playmat transform
  assert.ok(css.includes('translate3d(var(--board-tx, 0px), var(--board-ty, 0px), 0)'));
  assert.ok(css.includes('rotateX(var(--board-rx, 22deg))'));
  assert.ok(css.includes('rotateY(var(--board-ry, 0deg))'));
  assert.ok(css.includes('scale(var(--board-scale, 0.95))'));
  assert.ok(css.includes('--board-rx: 16deg;'));
  assert.ok(css.includes('--board-rx: 10deg;'));

  // Active dragging transition override must come after the 3D breakpoint rules in cascade
  const mobile3dIdx = css.indexOf('rotateX(var(--board-rx, 10deg))');
  const draggingOverrideIdx = css.indexOf('body.duel-3d-enabled.is-board-dragging .playmat-container');
  assert.ok(mobile3dIdx > 0 && draggingOverrideIdx > mobile3dIdx, 'is-board-dragging override must follow responsive 3D rules');

  // HTML buttons inside .duel-command-rail .rail-utils next to #btn-toggle-3d
  assert.match(html, /id="btn-toggle-3d"[\s\S]*?id="btn-board-camera-mode"[\s\S]*?id="btn-reset-board-camera"/);

  // app.js integration & guards
  assert.ok(appJs.includes('initBoardCamera('));
  assert.ok(appJs.includes('resetBoardCamera('));
  assert.ok(appJs.includes('shouldSuppressBoardClick()'));
  assert.ok(appJs.includes('syncBoardCameraLabels('));
  assert.ok(appJs.includes("document.body.classList.contains('is-board-dragging')"));

  // Regression contracts: HUD z-index above panned playmat, non-colliding rail groups, Solo rematch reset, local-space equip arrows, capture-phase click guard
  assert.match(css, /\.player-hud\s*\{[\s\S]*?z-index:\s*calc\(var\(--z-hand-dock\)\s*\+\s*2\)/);
  assert.match(css, /\.duel-command-rail\s*\{[\s\S]*?z-index:\s*calc\(var\(--z-hand-dock\)\s*\+\s*2\)/);
  assert.match(css, /\.command-rail-group\s*\{[\s\S]*?flex-shrink:\s*0;/);
  assert.match(appJs, /function launchSoloAfterRps[\s\S]*?resetBoardCamera\(\)/);
  assert.match(appJs, /function renderEquipArrows[\s\S]*?playmat\.clientWidth[\s\S]*?offsetLeft/);
  assert.match(appJs, /shouldSuppressCardClick\(\)\s*\|\|\s*shouldSuppressBoardClick\(\)/);

  const boardCameraJs = fs.readFileSync('public/js/boardCamera.js', 'utf8');
  assert.ok(boardCameraJs.includes("document.addEventListener('click', handleCaptureClick, true)"));
  assert.ok(boardCameraJs.includes("document.addEventListener('pointerdown', handleCapturePointerDown, true)"));
  assert.ok(boardCameraJs.includes("battlefieldEl.addEventListener('dblclick', handleDblClick)"));
});

test('boardCameraState auto-return exports DEFAULT_AUTO_RETURN_MS, normalizeAutoReturnMs, and shouldScheduleAutoReturn', async () => {
  const {
    DEFAULT_AUTO_RETURN_MS,
    normalizeAutoReturnMs,
    shouldScheduleAutoReturn
  } = await import('../public/js/boardCameraState.js');

  assert.equal(DEFAULT_AUTO_RETURN_MS, 3500);
  assert.equal(typeof normalizeAutoReturnMs, 'function');
  assert.equal(typeof shouldScheduleAutoReturn, 'function');

  // normalizeAutoReturnMs handles valid positive numbers, 0 (disabled), and negative/NaN fallbacks
  assert.equal(normalizeAutoReturnMs(5000), 5000);
  assert.equal(normalizeAutoReturnMs(1500), 1500);
  assert.equal(normalizeAutoReturnMs(0), 0);
  assert.equal(normalizeAutoReturnMs(-250), DEFAULT_AUTO_RETURN_MS);
  assert.equal(normalizeAutoReturnMs(NaN), DEFAULT_AUTO_RETURN_MS);
  assert.equal(normalizeAutoReturnMs('invalid'), DEFAULT_AUTO_RETURN_MS);
  assert.equal(normalizeAutoReturnMs(undefined), DEFAULT_AUTO_RETURN_MS);

  // shouldScheduleAutoReturn checks modified, idle, eligible, and delayMs > 0
  const base = createBoardCameraState(BOARD_CAMERA_PRESETS.desktop);
  const modified = applyTiltDelta(base, 40, -40);

  assert.equal(
    shouldScheduleAutoReturn(base, { isDragging: false, eligible: true, delayMs: DEFAULT_AUTO_RETURN_MS }),
    false,
    'unmodified camera must not schedule auto-return'
  );
  assert.equal(
    shouldScheduleAutoReturn(modified, { isDragging: true, eligible: true, delayMs: DEFAULT_AUTO_RETURN_MS }),
    false,
    'dragging camera must not schedule auto-return'
  );
  assert.equal(
    shouldScheduleAutoReturn(modified, { isDragging: false, eligible: false, delayMs: DEFAULT_AUTO_RETURN_MS }),
    false,
    'ineligible viewport must not schedule auto-return'
  );
  assert.equal(
    shouldScheduleAutoReturn(modified, { isDragging: false, eligible: true, delayMs: 0 }),
    false,
    'delayMs === 0 disables auto-return'
  );
  assert.equal(
    shouldScheduleAutoReturn(modified, { isDragging: false, eligible: true, delayMs: DEFAULT_AUTO_RETURN_MS }),
    true,
    'modified + idle + eligible + delayMs > 0 must schedule auto-return'
  );
});

test('boardCamera.js exports cancelBoardCameraAutoReturn, wires autoReturnMs / scheduleAutoReturn / cancelAutoReturn, and clears timer in resetBoardCamera and destroy', () => {
  const boardCameraJs = fs.readFileSync('public/js/boardCamera.js', 'utf8');
  assert.match(
    boardCameraJs,
    /export\s+(?:async\s+)?function\s+cancelBoardCameraAutoReturn\b/,
    'boardCamera.js must export cancelBoardCameraAutoReturn'
  );
  assert.ok(boardCameraJs.includes('autoReturnMs'), 'initBoardCamera must accept autoReturnMs');
  assert.ok(boardCameraJs.includes('scheduleAutoReturn'), 'boardCamera.js must wire scheduleAutoReturn');
  assert.ok(boardCameraJs.includes('cancelAutoReturn'), 'boardCamera.js must wire cancelAutoReturn');

  const resetStart = boardCameraJs.indexOf('export function resetBoardCamera');
  const initStart = boardCameraJs.indexOf('export function initBoardCamera');
  assert.ok(resetStart >= 0 && initStart > resetStart);
  const resetBody = boardCameraJs.slice(resetStart, initStart);
  assert.ok(resetBody.includes('cancelAutoReturn('), 'resetBoardCamera() must clear idle auto-return timer');

  const destroyStart = boardCameraJs.indexOf('const destroy =');
  assert.ok(destroyStart >= 0);
  const destroyBody = boardCameraJs.slice(destroyStart);
  assert.ok(destroyBody.includes('cancelAutoReturn('), 'destroy() must clear idle auto-return timer');
});

test('boardCameraState zoom helpers clamp cleanly, trigger isCameraModified, and reset/update defaults', async () => {
  const {
    BOARD_CAMERA_LIMITS,
    BOARD_CAMERA_PRESETS,
    createBoardCameraState,
    applyZoomDelta,
    setCameraZoom,
    isCameraModified,
    resetCamera,
    updateCameraDefaults
  } = await import('../public/js/boardCameraState.js');

  const base = createBoardCameraState(BOARD_CAMERA_PRESETS.desktop);
  assert.equal(base.scale, BOARD_CAMERA_PRESETS.desktop.defaultScale);
  assert.equal(isCameraModified(base), false);

  const zoomedIn = applyZoomDelta(base, 0.25);
  assert.ok(Math.abs(zoomedIn.scale - (base.defaultScale + 0.25)) < 1e-6);
  assert.equal(isCameraModified(zoomedIn), true);

  const maxClamped = setCameraZoom(base, 5);
  assert.equal(maxClamped.scale, BOARD_CAMERA_LIMITS.ZOOM_MAX);

  const minClamped = setCameraZoom(base, 0.1);
  assert.equal(minClamped.scale, BOARD_CAMERA_LIMITS.ZOOM_MIN);

  const reset = resetCamera(maxClamped);
  assert.equal(reset.scale, base.defaultScale);
  assert.equal(isCameraModified(reset), false);

  const trackedMobile = updateCameraDefaults(base, BOARD_CAMERA_PRESETS.mobilePortrait);
  assert.equal(trackedMobile.scale, BOARD_CAMERA_PRESETS.mobilePortrait.defaultScale);

  const preservedZoom = updateCameraDefaults(maxClamped, BOARD_CAMERA_PRESETS.mobilePortrait);
  assert.equal(preservedZoom.scale, BOARD_CAMERA_LIMITS.ZOOM_MAX);
});

test('zoom i18n keys, HTML rail buttons, and wheel/zoomBoardCamera contracts exist', () => {
  const html = fs.readFileSync('public/index.html', 'utf8');
  const boardCameraJs = fs.readFileSync('public/js/boardCamera.js', 'utf8');

  for (const lang of ['en', 'th']) {
    for (const key of ['boardCamZoomIn', 'boardCamZoomOut', 'boardCamZoomInTitle', 'boardCamZoomOutTitle', 'boardCamAnnounceZoom']) {
      assert.equal(typeof I18N_STRINGS[lang][key], 'string', `Missing I18N_STRINGS.${lang}.${key}`);
      assert.ok(I18N_STRINGS[lang][key].trim().length > 0, `Empty I18N_STRINGS.${lang}.${key}`);
    }
  }

  assert.match(html, /id="btn-board-camera-mode"[\s\S]*?id="btn-board-zoom-out"[\s\S]*?id="btn-board-zoom-in"[\s\S]*?id="btn-reset-board-camera"/);
  assert.match(boardCameraJs, /export\s+function\s+zoomBoardCamera\b/);
  assert.match(boardCameraJs, /export\s+function\s+setBoardCameraZoom\b/);
  assert.ok(boardCameraJs.includes("battlefieldEl.addEventListener('wheel', handleWheel"));
  assert.ok(boardCameraJs.includes("battlefieldEl.removeEventListener('wheel', handleWheel)"));
});
