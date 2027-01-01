/**
 * @fileoverview Interactive 3D Playmat Camera Controller (Pan, Tilt & Orbit)
 * Allows players to hold-click and drag on empty playmat space to tilt/orbit
 * (rotateX, rotateY) or pan/move (translateX, translateY) the 3D tabletop
 * without interfering with card clicks, drag-to-play, attack vectors, or zone picking.
 */

import {
  BOARD_CAMERA_LIMITS,
  DEFAULT_AUTO_RETURN_MS,
  createBoardCameraState,
  getResponsiveCameraDefaults,
  applyPanDelta,
  applyTiltDelta,
  applyZoomDelta,
  setCameraZoom,
  isCameraModified,
  normalizeAutoReturnMs,
  resetCamera,
  shouldScheduleAutoReturn,
  updateCameraDefaults
} from './boardCameraState.js';
import { t } from './i18n.js';

const CLICK_SUPPRESS_MS = 200;

const HARD_EXCLUDED_SELECTOR = [
  '.opponent-hud',
  '.player-bottom-dock',
  '.duel-command-rail',
  '#chain-stack-overlay',
  '#ygopro-card-strip',
  '#field-pick-banner',
  '#chain-prompt-bar',
  '.ygopro-card-cmds',
  '.phase-bar-overlay',
  '.lingering-hud-pill',
  '.lingering-hud-popover',
  'button',
  'a',
  'input',
  'select',
  'textarea',
  '[contenteditable="true"]'
].join(', ');

const PRIMARY_EXCLUDED_SELECTOR = [
  '.duel-card',
  '.zone-pick-target',
  '.card-pick-target',
  '.card-pick-selected',
  '.card-pick-locked',
  '.deck-pile-slot',
  '.oct-zone-btn',
  '.phase-orb-stack',
  '.phase-steps',
  '.lingering-hud-mount'
].join(', ');

const ALT_EXCLUDED_SELECTOR = [
  '.duel-card.draggable-card',
  '.zone-pick-target',
  '.card-pick-target',
  '.card-pick-selected',
  '.card-pick-locked'
].join(', ');

let cameraState = createBoardCameraState();
let suppressClickUntil = 0;
let suppressNextSyntheticClick = false;
let initializedCleanup = null;
let activeDragAbort = null;
let onCameraChangeCb = null;
let getLangCb = () => 'en';
let onButtonSfxCb = null;
let resetTransitionTimer = null;
let configuredAutoReturnMs = DEFAULT_AUTO_RETURN_MS;
let autoReturnTimer = null;
let isBoardDragging = false;
let activeBossPunchAnim = null;

function cancelBossCameraPunch() {
  if (!activeBossPunchAnim) return;
  try {
    activeBossPunchAnim.cancel();
  } catch {
    // ignore animation cancel errors
  }
  activeBossPunchAnim = null;
}

/**
 * Smooth cinematic 3D camera zoom-punch toward a summoned Boss monster's zone.
 * Composes via individual `translate` / `scale` WAAPI tracks so the player's
 * custom orbit, tilt, pan, and zoom (`--board-*` transform vars) are never overwritten.
 * @param {DOMRect|null} [targetRect=null]
 * @param {{ durationMs?: number, zoomBoost?: number }} [opts]
 * @returns {boolean}
 */
export function triggerBossCameraPunch(targetRect = null, opts = {}) {
  if (typeof document === 'undefined' || typeof window === 'undefined') return false;
  if (isBoardDragging || !isBoardCameraActive()) return false;
  const playmatEl = document.getElementById('playmat-container');
  if (!playmatEl || typeof playmatEl.animate !== 'function') return false;

  const isCompact = (window.innerWidth || 1280) < 768;
  const zoomBoost = Number.isFinite(opts.zoomBoost)
    ? Math.max(1.02, Math.min(1.12, opts.zoomBoost))
    : (isCompact ? 1.045 : 1.072);
  const durationMs = Number.isFinite(opts.durationMs) ? Math.max(450, opts.durationMs) : 1180;

  let shiftX = 0;
  let shiftY = isCompact ? -6 : -10;
  if (targetRect && Number.isFinite(targetRect.left) && Number.isFinite(targetRect.width)) {
    const playRect = playmatEl.getBoundingClientRect?.();
    if (playRect && playRect.width > 0 && playRect.height > 0) {
      const slotCx = targetRect.left + targetRect.width * 0.5;
      const slotCy = targetRect.top + targetRect.height * 0.5;
      const playCx = playRect.left + playRect.width * 0.5;
      const playCy = playRect.top + playRect.height * 0.5;
      const normX = Math.max(-1, Math.min(1, (slotCx - playCx) / (playRect.width * 0.5)));
      const normY = Math.max(-1, Math.min(1, (slotCy - playCy) / (playRect.height * 0.5)));
      const maxShiftX = isCompact ? 14 : 26;
      const maxShiftY = isCompact ? 10 : 18;
      shiftX = -normX * maxShiftX;
      shiftY = -normY * maxShiftY;
    }
  }

  cancelBossCameraPunch();
  const settleScale = (1 + (zoomBoost - 1) * 0.58).toFixed(3);
  const peakScale = zoomBoost.toFixed(3);
  const anim = playmatEl.animate(
    [
      { translate: '0px 0px', scale: '1' },
      { translate: `${shiftX.toFixed(1)}px ${shiftY.toFixed(1)}px`, scale: peakScale, offset: 0.17 },
      { translate: `${(shiftX * 0.72).toFixed(1)}px ${(shiftY * 0.72).toFixed(1)}px`, scale: settleScale, offset: 0.62 },
      { translate: '0px 0px', scale: '1' }
    ],
    {
      duration: durationMs,
      easing: 'cubic-bezier(0.16, 1, 0.3, 1)'
    }
  );
  activeBossPunchAnim = anim;
  anim.finished?.catch(() => {}).finally(() => {
    if (activeBossPunchAnim === anim) {
      activeBossPunchAnim = null;
    }
  });
  return true;
}

function cancelAutoReturn() {
  if (autoReturnTimer !== null) {
    clearTimeout(autoReturnTimer);
    autoReturnTimer = null;
  }
}

function scheduleAutoReturn() {
  cancelAutoReturn();
  if (
    !shouldScheduleAutoReturn(cameraState, {
      isDragging: isBoardDragging,
      eligible: isViewport3dEligible(),
      delayMs: configuredAutoReturnMs
    })
  ) {
    return;
  }
  autoReturnTimer = setTimeout(() => {
    autoReturnTimer = null;
    if (isBoardDragging || !isViewport3dEligible() || !isCameraModified(cameraState)) {
      return;
    }
    if (typeof document !== 'undefined' && document.body?.classList.contains('is-card-dragging')) {
      scheduleAutoReturn();
      return;
    }
    resetBoardCamera({ announce: false });
  }, configuredAutoReturnMs);
}

/**
 * Cancel any pending idle auto-return timer (e.g. during modal or tutorial focus).
 */
export function cancelBoardCameraAutoReturn() {
  cancelAutoReturn();
}

function resolveLang() {
  try {
    const lang = getLangCb?.();
    return lang === 'th' ? 'th' : 'en';
  } catch {
    return 'en';
  }
}

function announceLive(msg) {
  const region = document.getElementById('duel-live-region');
  if (!region || !msg) return;
  region.textContent = '';
  requestAnimationFrame(() => {
    region.textContent = msg;
  });
}

function isViewport3dEligible() {
  if (typeof window === 'undefined') return false;
  if (typeof window.matchMedia === 'function') {
    if (!window.matchMedia('(min-height: 541px)').matches) return false;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
  } else if (Number.isFinite(window.innerHeight) && window.innerHeight <= 540) {
    return false;
  }
  return true;
}

function isBoardCameraActive() {
  if (typeof document === 'undefined' || !document.body) return false;
  if (!document.body.classList.contains('duel-3d-enabled')) return false;
  if (document.body.classList.contains('is-card-dragging')) return false;
  if (!isViewport3dEligible()) return false;
  const duelScreen = document.getElementById('screen-duel');
  if (duelScreen && !duelScreen.classList.contains('active')) return false;
  return true;
}

function applyCameraToDom(playmatEl) {
  const el = playmatEl || document.getElementById('playmat-container');
  const modified = isCameraModified(cameraState);

  if (el) {
    if (modified && isViewport3dEligible() && document.body?.classList.contains('duel-3d-enabled')) {
      el.style.setProperty('--board-tx', `${cameraState.tx.toFixed(1)}px`);
      el.style.setProperty('--board-ty', `${cameraState.ty.toFixed(1)}px`);
      el.style.setProperty('--board-rx', `${cameraState.rx.toFixed(2)}deg`);
      el.style.setProperty('--board-ry', `${cameraState.ry.toFixed(2)}deg`);
      el.style.setProperty('--board-scale', `${(cameraState.scale ?? cameraState.defaultScale).toFixed(3)}`);
    } else {
      el.style.removeProperty('--board-tx');
      el.style.removeProperty('--board-ty');
      el.style.removeProperty('--board-rx');
      el.style.removeProperty('--board-ry');
      el.style.removeProperty('--board-scale');
    }
  }

  if (typeof document !== 'undefined' && document.body) {
    const activeModified = modified && isViewport3dEligible() && document.body.classList.contains('duel-3d-enabled');
    document.body.classList.toggle('is-board-camera-modified', activeModified);
    document.body.classList.toggle('board-camera-mode-pan', cameraState.mode === 'pan');
    const currentScale = cameraState.scale ?? cameraState.defaultScale;
    const zoomOutBtn = document.getElementById('btn-board-zoom-out');
    const zoomInBtn = document.getElementById('btn-board-zoom-in');
    if (zoomOutBtn) zoomOutBtn.disabled = currentScale <= BOARD_CAMERA_LIMITS.ZOOM_MIN + 0.001;
    if (zoomInBtn) zoomInBtn.disabled = currentScale >= BOARD_CAMERA_LIMITS.ZOOM_MAX - 0.001;
  }

  return modified;
}

export function syncBoardCameraLabels(lang = resolveLang()) {
  const safeLang = lang === 'th' ? 'th' : 'en';
  const modeBtn = document.getElementById('btn-board-camera-mode');
  const modeLabel = document.getElementById('rail-camera-mode-label');
  const resetBtn = document.getElementById('btn-reset-board-camera');
  const resetLabel = document.getElementById('rail-camera-reset-label');

  const isPan = cameraState.mode === 'pan';
  if (modeBtn) {
    modeBtn.dataset.cameraMode = cameraState.mode;
    modeBtn.classList.toggle('is-active', isPan);
    modeBtn.setAttribute('aria-pressed', String(isPan));
    const title = t(safeLang, isPan ? 'boardCamModeTitlePan' : 'boardCamModeTitleRotate');
    modeBtn.setAttribute('title', title);
    modeBtn.setAttribute('aria-label', title);
  }
  if (modeLabel) {
    modeLabel.textContent = t(safeLang, isPan ? 'boardCamModePan' : 'boardCamModeRotate');
  }
  if (resetBtn) {
    const resetTitle = t(safeLang, 'boardCamResetTitle');
    resetBtn.setAttribute('title', resetTitle);
    resetBtn.setAttribute('aria-label', resetTitle);
  }
  if (resetLabel) {
    resetLabel.textContent = t(safeLang, 'boardCamReset');
  }
  const zoomOutBtn = document.getElementById('btn-board-zoom-out');
  const zoomInBtn = document.getElementById('btn-board-zoom-in');
  if (zoomOutBtn) {
    const title = t(safeLang, 'boardCamZoomOutTitle');
    zoomOutBtn.setAttribute('title', title);
    zoomOutBtn.setAttribute('aria-label', title);
  }
  if (zoomInBtn) {
    const title = t(safeLang, 'boardCamZoomInTitle');
    zoomInBtn.setAttribute('title', title);
    zoomInBtn.setAttribute('aria-label', title);
  }
}

export function shouldSuppressBoardClick() {
  return Date.now() < suppressClickUntil;
}

export function getBoardCameraMode() {
  return cameraState.mode;
}

export function getBoardCameraSnapshot() {
  return { ...cameraState, modified: isCameraModified(cameraState) };
}

export function setBoardCameraMode(mode, { announce = false } = {}) {
  const nextMode = mode === 'pan' ? 'pan' : 'rotate';
  cameraState = { ...cameraState, mode: nextMode };
  applyCameraToDom();
  syncBoardCameraLabels(resolveLang());
  if (announce) {
    announceLive(t(resolveLang(), nextMode === 'pan' ? 'boardCamAnnounceModePan' : 'boardCamAnnounceModeRotate'));
  }
  onCameraChangeCb?.({ phase: 'mode', state: { ...cameraState }, modified: isCameraModified(cameraState) });
  if (isCameraModified(cameraState)) {
    scheduleAutoReturn();
  }
  return nextMode;
}

export function zoomBoardCamera(deltaScale, { announce = false } = {}) {
  if (!isViewport3dEligible() || !document.body?.classList.contains('duel-3d-enabled')) {
    return { ...cameraState };
  }
  cameraState = applyZoomDelta(cameraState, deltaScale);
  const modified = applyCameraToDom();
  if (announce) {
    const pct = Math.round((cameraState.scale ?? cameraState.defaultScale) * 100);
    announceLive(t(resolveLang(), 'boardCamAnnounceZoom').replace('{pct}', String(pct)));
  }
  onCameraChangeCb?.({ phase: 'zoom', state: { ...cameraState }, modified });
  if (modified) {
    scheduleAutoReturn();
  } else {
    cancelAutoReturn();
  }
  return { ...cameraState };
}

export function setBoardCameraZoom(targetScale, { announce = false } = {}) {
  if (!isViewport3dEligible() || !document.body?.classList.contains('duel-3d-enabled')) {
    return { ...cameraState };
  }
  cameraState = setCameraZoom(cameraState, targetScale);
  const modified = applyCameraToDom();
  if (announce) {
    const pct = Math.round((cameraState.scale ?? cameraState.defaultScale) * 100);
    announceLive(t(resolveLang(), 'boardCamAnnounceZoom').replace('{pct}', String(pct)));
  }
  onCameraChangeCb?.({ phase: 'zoom', state: { ...cameraState }, modified });
  if (modified) {
    scheduleAutoReturn();
  } else {
    cancelAutoReturn();
  }
  return { ...cameraState };
}

export function resetBoardCamera({ announce = false } = {}) {
  cancelAutoReturn();
  cancelBossCameraPunch();
  if (typeof activeDragAbort === 'function') {
    activeDragAbort();
  }
  suppressClickUntil = 0;
  suppressNextSyntheticClick = false;
  const defaults = getResponsiveCameraDefaults(typeof window !== 'undefined' ? window.innerWidth : 1440);
  cameraState = resetCamera(updateCameraDefaults(cameraState, defaults));
  cancelAutoReturn();
  applyCameraToDom();

  if (announce) {
    announceLive(t(resolveLang(), 'boardCamAnnounceReset'));
  }
  onCameraChangeCb?.({ phase: 'reset', state: { ...cameraState }, modified: false });

  // Re-notify once after the smooth CSS reset transform finishes so SVG overlays re-align accurately
  if (resetTransitionTimer !== null) {
    clearTimeout(resetTransitionTimer);
    resetTransitionTimer = null;
  }
  if (typeof window !== 'undefined' && typeof onCameraChangeCb === 'function') {
    resetTransitionTimer = setTimeout(() => {
      resetTransitionTimer = null;
      onCameraChangeCb?.({ phase: 'reset-settled', state: { ...cameraState }, modified: isCameraModified(cameraState) });
    }, 380);
  }

  return { ...cameraState };
}

/**
 * Initialize interactive 3D playmat camera listeners and command rail controls.
 * @param {{ onCameraChange?: Function, getLang?: () => string, onButtonClickSfx?: () => void, autoReturnMs?: number }} [options]
 */
export function initBoardCamera({
  onCameraChange = null,
  getLang = null,
  onButtonClickSfx = null,
  autoReturnMs = DEFAULT_AUTO_RETURN_MS
} = {}) {
  if (typeof initializedCleanup === 'function') {
    initializedCleanup();
    initializedCleanup = null;
  }

  cancelAutoReturn();
  isBoardDragging = false;
  configuredAutoReturnMs = normalizeAutoReturnMs(autoReturnMs);
  onCameraChangeCb = typeof onCameraChange === 'function' ? onCameraChange : null;
  getLangCb = typeof getLang === 'function' ? getLang : () => document.documentElement?.lang || 'en';
  onButtonSfxCb = typeof onButtonClickSfx === 'function' ? onButtonClickSfx : null;

  let isDestroyed = false;

  const defaults = getResponsiveCameraDefaults(typeof window !== 'undefined' ? window.innerWidth : 1440);
  cameraState = createBoardCameraState({ ...defaults, mode: 'rotate' });

  const battlefieldEl = document.querySelector('.battlefield-area');
  const playmatEl = document.getElementById('playmat-container');
  const modeBtn = document.getElementById('btn-board-camera-mode');
  const zoomOutBtn = document.getElementById('btn-board-zoom-out');
  const zoomInBtn = document.getElementById('btn-board-zoom-in');
  const resetBtn = document.getElementById('btn-reset-board-camera');

  applyCameraToDom(playmatEl);
  syncBoardCameraLabels(resolveLang());

  if (!battlefieldEl || !playmatEl) {
    return () => {};
  }

  const isTargetExcluded = (target, ev) => {
    if (!target || typeof target.closest !== 'function') return true;
    if (target.closest(HARD_EXCLUDED_SELECTOR)) return true;

    // Middle mouse can pan from anywhere inside the playmat/empty battlefield
    if (ev.button === 1) {
      return false;
    }

    // Alt + Left-Click allows forced orbit even over static cards/piles without racing dragPlay
    if (ev.altKey) {
      return Boolean(target.closest(ALT_EXCLUDED_SELECTOR));
    }

    return Boolean(target.closest(PRIMARY_EXCLUDED_SELECTOR));
  };

  const handlePointerDown = (downEvent) => {
    if (downEvent.button !== 0 && downEvent.button !== 1) return;
    if (downEvent.isPrimary === false) return;
    if (!isBoardCameraActive()) return;
    if (isTargetExcluded(downEvent.target, downEvent)) return;

    cancelAutoReturn();

    // Cancel any leftover gesture before starting a new one
    if (typeof activeDragAbort === 'function') {
      activeDragAbort();
    }

    const isMiddleButton = downEvent.button === 1;
    if (isMiddleButton) {
      // Prevent browser middle-click autoscroll icon
      downEvent.preventDefault();
    }

    const activePointerId = downEvent.pointerId;
    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    let lastX = startX;
    let lastY = startY;
    let pendingDx = 0;
    let pendingDy = 0;
    let pendingShiftPan = downEvent.shiftKey;
    let isDragging = false;
    let isCleanedUp = false;
    let rafId = null;

    const flushFrame = () => {
      rafId = null;
      if (isCleanedUp || !isDragging) return;
      if (!isBoardCameraActive()) {
        cleanup(false);
        return;
      }
      if (pendingDx === 0 && pendingDy === 0) return;

      const dx = pendingDx;
      const dy = pendingDy;
      pendingDx = 0;
      pendingDy = 0;

      const usePan = isMiddleButton || cameraState.mode === 'pan' || pendingShiftPan;
      cameraState = usePan
        ? applyPanDelta(cameraState, dx, dy)
        : applyTiltDelta(cameraState, dx, dy);

      applyCameraToDom(playmatEl);
    };

    const cleanup = (wasCompletedDrag = false) => {
      if (isCleanedUp) return;
      isCleanedUp = true;

      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
      if (wasCompletedDrag && isDragging && (pendingDx !== 0 || pendingDy !== 0)) {
        const usePan = isMiddleButton || cameraState.mode === 'pan' || pendingShiftPan;
        cameraState = usePan
          ? applyPanDelta(cameraState, pendingDx, pendingDy)
          : applyTiltDelta(cameraState, pendingDx, pendingDy);
        pendingDx = 0;
        pendingDy = 0;
        applyCameraToDom(playmatEl);
      }

      const dragged = isDragging;
      isDragging = false;
      isBoardDragging = false;
      if (activeDragAbort === abortDrag) {
        activeDragAbort = null;
      }

      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleCancel);
      window.removeEventListener('blur', handleCancel);
      battlefieldEl.removeEventListener('lostpointercapture', handleCancel);
      document.removeEventListener('keydown', handleDragKeyDown);
      document.removeEventListener('visibilitychange', handleVisibility);

      document.body?.classList.remove('is-board-dragging');

      if (dragged) {
        suppressClickUntil = Date.now() + CLICK_SUPPRESS_MS;
        suppressNextSyntheticClick = true;
        onCameraChangeCb?.({
          phase: 'end',
          state: { ...cameraState },
          modified: isCameraModified(cameraState)
        });
      }

      if (!isDestroyed) {
        scheduleAutoReturn();
      }
    };

    const abortDrag = () => cleanup(false);

    const handleMove = (moveEvent) => {
      if (isCleanedUp || moveEvent.pointerId !== activePointerId) return;
      if (document.body?.classList.contains('is-card-dragging') || !isBoardCameraActive()) {
        cleanup(false);
        return;
      }

      const cx = moveEvent.clientX;
      const cy = moveEvent.clientY;
      const nextShiftPan = Boolean(moveEvent.shiftKey);
      if (isDragging && nextShiftPan !== pendingShiftPan && (pendingDx !== 0 || pendingDy !== 0)) {
        // Flush deltas accumulated before Shift toggled so pan/tilt frames never mix
        flushFrame();
      }
      pendingShiftPan = nextShiftPan;

      if (!isDragging) {
        const dist = Math.hypot(cx - startX, cy - startY);
        if (dist < BOARD_CAMERA_LIMITS.DRAG_THRESHOLD_PX) return;

        isDragging = true;
        isBoardDragging = true;
        cancelAutoReturn();
        document.body?.classList.add('is-board-dragging');
        try {
          window.getSelection?.()?.removeAllRanges?.();
        } catch {
          // Ignore selection clearing errors
        }
        onCameraChangeCb?.({
          phase: 'start',
          state: { ...cameraState },
          modified: isCameraModified(cameraState)
        });
      }

      if (moveEvent.cancelable) {
        moveEvent.preventDefault();
      }

      pendingDx += cx - lastX;
      pendingDy += cy - lastY;
      lastX = cx;
      lastY = cy;

      if (rafId === null) {
        rafId = requestAnimationFrame(flushFrame);
      }
    };

    const handleUp = (upEvent) => {
      if (isCleanedUp || upEvent.pointerId !== activePointerId) return;
      cleanup(true);
    };

    const handleCancel = (cancelEvent) => {
      if (isCleanedUp) return;
      if (cancelEvent?.pointerId !== undefined && cancelEvent.pointerId !== activePointerId) return;
      cleanup(false);
    };

    const handleDragKeyDown = (keyEvent) => {
      if (keyEvent.key === 'Escape') {
        cleanup(false);
      }
    };

    const handleVisibility = () => {
      if (document.hidden) cleanup(false);
    };

    activeDragAbort = abortDrag;
    window.addEventListener('pointermove', handleMove, { passive: false });
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleCancel);
    window.addEventListener('blur', handleCancel);
    battlefieldEl.addEventListener('lostpointercapture', handleCancel);
    document.addEventListener('keydown', handleDragKeyDown);
    document.addEventListener('visibilitychange', handleVisibility);
  };

  const handleCapturePointerDown = () => {
    // A brand-new intentional pointer interaction immediately supersedes any trailing click suppression
    suppressClickUntil = 0;
    suppressNextSyntheticClick = false;
  };

  const handleCaptureClick = (ev) => {
    if (suppressNextSyntheticClick && Date.now() < suppressClickUntil) {
      suppressNextSyntheticClick = false;
      ev.preventDefault();
      ev.stopPropagation();
      ev.stopImmediatePropagation();
    }
  };

  const handleAuxClick = (ev) => {
    if (ev.button === 1 && shouldSuppressBoardClick()) {
      ev.preventDefault();
    }
  };

  const handleDblClick = (ev) => {
    if (!isBoardCameraActive()) return;
    if (ev.target?.closest?.(HARD_EXCLUDED_SELECTOR)) return;
    if (ev.target?.closest?.(PRIMARY_EXCLUDED_SELECTOR)) return;
    if (!isCameraModified(cameraState)) return;
    ev.preventDefault();
    onButtonSfxCb?.();
    resetBoardCamera({ announce: true });
  };

  const handleKeyDown = (ev) => {
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const activeEl = document.activeElement;
    const tag = activeEl?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || activeEl?.isContentEditable) return;
    if (document.querySelector('dialog[open]')) return;
    if (!isBoardCameraActive()) return;

    if (ev.key === '+' || ev.key === '=') {
      ev.preventDefault();
      onButtonSfxCb?.();
      zoomBoardCamera(BOARD_CAMERA_LIMITS.ZOOM_STEP, { announce: true });
      return;
    }
    if (ev.key === '-' || ev.key === '_') {
      ev.preventDefault();
      onButtonSfxCb?.();
      zoomBoardCamera(-BOARD_CAMERA_LIMITS.ZOOM_STEP, { announce: true });
      return;
    }
    if ((ev.key !== 'r' && ev.key !== 'R' && ev.key !== '0') || ev.shiftKey) return;
    if (!isCameraModified(cameraState)) return;

    ev.preventDefault();
    onButtonSfxCb?.();
    resetBoardCamera({ announce: true });
  };

  const handleWheel = (ev) => {
    if (!isBoardCameraActive()) return;
    if (ev.target?.closest?.(HARD_EXCLUDED_SELECTOR)) return;
    if (!Number.isFinite(ev.deltaY) || ev.deltaY === 0) return;
    ev.preventDefault();
    cancelAutoReturn();
    const rawDelta = -ev.deltaY * BOARD_CAMERA_LIMITS.ZOOM_WHEEL_SENSITIVITY;
    const clampedDelta = Math.max(-0.18, Math.min(0.18, rawDelta));
    zoomBoardCamera(clampedDelta);
  };

  // Two-finger touch pinch-to-zoom on battlefield
  const touchPointers = new Map();
  let lastPinchDist = null;
  const getPinchDist = () => {
    const pts = Array.from(touchPointers.values());
    if (pts.length < 2) return null;
    return Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  };
  const handleTouchPointerDown = (ev) => {
    if (ev.pointerType !== 'touch' || !isBoardCameraActive()) return;
    if (ev.target?.closest?.(HARD_EXCLUDED_SELECTOR)) return;
    touchPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (touchPointers.size === 2) {
      cancelAutoReturn();
      if (typeof activeDragAbort === 'function') {
        activeDragAbort();
      }
      lastPinchDist = getPinchDist();
    }
  };
  const handleTouchPointerMove = (ev) => {
    if (ev.pointerType !== 'touch' || !touchPointers.has(ev.pointerId)) return;
    touchPointers.set(ev.pointerId, { x: ev.clientX, y: ev.clientY });
    if (touchPointers.size === 2) {
      const dist = getPinchDist();
      if (dist !== null && lastPinchDist !== null && lastPinchDist > 10) {
        const deltaScale = ((dist - lastPinchDist) / lastPinchDist) * 0.9;
        if (Math.abs(deltaScale) > 0.002) {
          zoomBoardCamera(deltaScale);
        }
      }
      lastPinchDist = dist;
    }
  };
  const handleTouchPointerUp = (ev) => {
    if (touchPointers.has(ev.pointerId)) {
      touchPointers.delete(ev.pointerId);
      if (touchPointers.size < 2) {
        lastPinchDist = null;
        if (isCameraModified(cameraState)) scheduleAutoReturn();
      }
    }
  };

  const handleModeClick = (ev) => {
    ev.stopPropagation();
    const next = cameraState.mode === 'pan' ? 'rotate' : 'pan';
    onButtonSfxCb?.();
    setBoardCameraMode(next, { announce: true });
  };

  const handleZoomOutClick = (ev) => {
    ev.stopPropagation();
    onButtonSfxCb?.();
    zoomBoardCamera(-BOARD_CAMERA_LIMITS.ZOOM_STEP, { announce: true });
  };

  const handleZoomInClick = (ev) => {
    ev.stopPropagation();
    onButtonSfxCb?.();
    zoomBoardCamera(BOARD_CAMERA_LIMITS.ZOOM_STEP, { announce: true });
  };

  const handleResetClick = (ev) => {
    ev.stopPropagation();
    onButtonSfxCb?.();
    resetBoardCamera({ announce: true });
  };

  let resizeRafId = null;
  const handleResize = () => {
    if (resizeRafId !== null) return;
    resizeRafId = requestAnimationFrame(() => {
      resizeRafId = null;
      if (!isViewport3dEligible()) {
        cancelAutoReturn();
        if (typeof activeDragAbort === 'function') {
          activeDragAbort();
        }
      }
      const nextDefaults = getResponsiveCameraDefaults(window.innerWidth);
      cameraState = updateCameraDefaults(cameraState, nextDefaults);
      applyCameraToDom(playmatEl);
    });
  };

  document.addEventListener('pointerdown', handleCapturePointerDown, true);
  document.addEventListener('click', handleCaptureClick, true);
  battlefieldEl.addEventListener('pointerdown', handlePointerDown);
  battlefieldEl.addEventListener('pointerdown', handleTouchPointerDown);
  battlefieldEl.addEventListener('wheel', handleWheel, { passive: false });
  battlefieldEl.addEventListener('auxclick', handleAuxClick);
  battlefieldEl.addEventListener('dblclick', handleDblClick);
  window.addEventListener('pointermove', handleTouchPointerMove, { passive: true });
  window.addEventListener('pointerup', handleTouchPointerUp);
  window.addEventListener('pointercancel', handleTouchPointerUp);
  document.addEventListener('keydown', handleKeyDown);
  window.addEventListener('resize', handleResize, { passive: true });
  modeBtn?.addEventListener('click', handleModeClick);
  zoomOutBtn?.addEventListener('click', handleZoomOutClick);
  zoomInBtn?.addEventListener('click', handleZoomInClick);
  resetBtn?.addEventListener('click', handleResetClick);

  const destroy = () => {
    isDestroyed = true;
    cancelAutoReturn();
    cancelBossCameraPunch();
    if (typeof activeDragAbort === 'function') {
      activeDragAbort();
    }
    isBoardDragging = false;
    touchPointers.clear();
    lastPinchDist = null;
    cancelAutoReturn();
    if (resizeRafId !== null) {
      cancelAnimationFrame(resizeRafId);
      resizeRafId = null;
    }
    if (resetTransitionTimer !== null) {
      clearTimeout(resetTransitionTimer);
      resetTransitionTimer = null;
    }
    suppressClickUntil = 0;
    suppressNextSyntheticClick = false;
    document.removeEventListener('pointerdown', handleCapturePointerDown, true);
    document.removeEventListener('click', handleCaptureClick, true);
    battlefieldEl.removeEventListener('pointerdown', handlePointerDown);
    battlefieldEl.removeEventListener('pointerdown', handleTouchPointerDown);
    battlefieldEl.removeEventListener('wheel', handleWheel);
    battlefieldEl.removeEventListener('auxclick', handleAuxClick);
    battlefieldEl.removeEventListener('dblclick', handleDblClick);
    window.removeEventListener('pointermove', handleTouchPointerMove);
    window.removeEventListener('pointerup', handleTouchPointerUp);
    window.removeEventListener('pointercancel', handleTouchPointerUp);
    document.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('resize', handleResize);
    modeBtn?.removeEventListener('click', handleModeClick);
    zoomOutBtn?.removeEventListener('click', handleZoomOutClick);
    zoomInBtn?.removeEventListener('click', handleZoomInClick);
    resetBtn?.removeEventListener('click', handleResetClick);
  };

  initializedCleanup = destroy;
  return destroy;
}
