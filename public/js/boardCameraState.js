/**
 * @fileoverview Pure, DOM-free state and math helpers for the interactive 3D
 * playmat camera (pan, tilt, orbit, responsive defaults, and reset).
 */

export const BOARD_CAMERA_LIMITS = Object.freeze({
  DRAG_THRESHOLD_PX: 6,
  TILT_X_MIN: 0,
  TILT_X_MAX: 48,
  ORBIT_Y_MIN: -35,
  ORBIT_Y_MAX: 35,
  PAN_X_MIN: -160,
  PAN_X_MAX: 160,
  PAN_Y_MIN: -110,
  PAN_Y_MAX: 110,
  // [PLACEHOLDER] Playtest-tunable input sensitivities
  SENSITIVITY_TILT_X: 0.22,
  SENSITIVITY_ORBIT_Y: 0.22,
  SENSITIVITY_PAN: 1.0,
  MODIFIED_EPSILON: 0.05,
  ZOOM_MIN: 0.65,
  ZOOM_MAX: 1.55,
  ZOOM_STEP: 0.12,
  ZOOM_WHEEL_SENSITIVITY: 0.0012,
  ZOOM_EPSILON: 0.005
});

export const BOARD_CAMERA_PRESETS = Object.freeze({
  desktop: Object.freeze({ defaultRx: 22, defaultScale: 0.95 }),
  tablet: Object.freeze({ defaultRx: 16, defaultScale: 0.96 }),
  mobilePortrait: Object.freeze({ defaultRx: 10, defaultScale: 0.98 })
});

export const DEFAULT_AUTO_RETURN_MS = 3500;

/**
 * Normalize an auto-return idle delay in milliseconds.
 * `0` disables auto-return; finite positive numbers round to a positive integer;
 * invalid or negative values fall back to DEFAULT_AUTO_RETURN_MS.
 * @param {number} ms
 * @returns {number}
 */
export function normalizeAutoReturnMs(ms) {
  if (ms === 0) return 0;
  if (typeof ms === 'number' && Number.isFinite(ms) && ms > 0) {
    return Math.max(1, Math.round(ms));
  }
  return DEFAULT_AUTO_RETURN_MS;
}

/**
 * Determine whether the idle auto-return timer should be scheduled for the current camera state.
 * @param {ReturnType<typeof createBoardCameraState>} state
 * @param {{ isDragging?: boolean, eligible?: boolean, delayMs?: number }} [options]
 * @returns {boolean}
 */
export function shouldScheduleAutoReturn(state, options = {}) {
  const {
    isDragging = false,
    eligible = true,
    delayMs = DEFAULT_AUTO_RETURN_MS
  } = options || {};
  return (
    normalizeAutoReturnMs(delayMs) > 0 &&
    Boolean(eligible) &&
    !isDragging &&
    isCameraModified(state)
  );
}

/**
 * Clamp a numeric value safely into [min, max].
 * Non-finite NaN values fall back to 0 clamped into [min, max].
 * @param {number} val
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
export function clamp(val, min, max) {
  const lo = Math.min(min, max);
  const hi = Math.max(min, max);
  if (typeof val !== 'number' || Number.isNaN(val)) {
    return Math.min(hi, Math.max(lo, 0));
  }
  return Math.min(hi, Math.max(lo, val));
}

/**
 * Resolve responsive default tilt angle and scale matching CSS breakpoints.
 * @param {number} viewportWidth
 * @returns {{ defaultRx: number, defaultScale: number }}
 */
export function getResponsiveCameraDefaults(viewportWidth) {
  const width = Number.isFinite(viewportWidth) ? viewportWidth : 1440;
  if (width <= 767) return { ...BOARD_CAMERA_PRESETS.mobilePortrait };
  if (width <= 1023) return { ...BOARD_CAMERA_PRESETS.tablet };
  return { ...BOARD_CAMERA_PRESETS.desktop };
}

/**
 * Create a fresh board camera state object.
 * @param {{ defaultRx?: number, defaultScale?: number, mode?: 'rotate' | 'pan' }} [config]
 */
export function createBoardCameraState({
  defaultRx = BOARD_CAMERA_PRESETS.desktop.defaultRx,
  defaultScale = BOARD_CAMERA_PRESETS.desktop.defaultScale,
  mode = 'rotate'
} = {}) {
  const safeDefaultRx = clamp(
    Number.isFinite(defaultRx) ? defaultRx : BOARD_CAMERA_PRESETS.desktop.defaultRx,
    BOARD_CAMERA_LIMITS.TILT_X_MIN,
    BOARD_CAMERA_LIMITS.TILT_X_MAX
  );
  const safeDefaultScale = Number.isFinite(defaultScale) && defaultScale > 0
    ? defaultScale
    : BOARD_CAMERA_PRESETS.desktop.defaultScale;

  return {
    tx: 0,
    ty: 0,
    rx: safeDefaultRx,
    ry: 0,
    scale: safeDefaultScale,
    defaultRx: safeDefaultRx,
    defaultScale: safeDefaultScale,
    mode: mode === 'pan' ? 'pan' : 'rotate'
  };
}

/**
 * Apply pointer pan delta (pixels) and clamp within safe HUD-clear bounds.
 * @param {ReturnType<typeof createBoardCameraState>} state
 * @param {number} dx
 * @param {number} dy
 * @param {typeof BOARD_CAMERA_LIMITS} [limits]
 */
export function applyPanDelta(state, dx, dy, limits = BOARD_CAMERA_LIMITS) {
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  const sens = Number.isFinite(limits?.SENSITIVITY_PAN)
    ? limits.SENSITIVITY_PAN
    : BOARD_CAMERA_LIMITS.SENSITIVITY_PAN;

  const tx = clamp(
    state.tx + safeDx * sens,
    limits?.PAN_X_MIN ?? BOARD_CAMERA_LIMITS.PAN_X_MIN,
    limits?.PAN_X_MAX ?? BOARD_CAMERA_LIMITS.PAN_X_MAX
  );
  const ty = clamp(
    state.ty + safeDy * sens,
    limits?.PAN_Y_MIN ?? BOARD_CAMERA_LIMITS.PAN_Y_MIN,
    limits?.PAN_Y_MAX ?? BOARD_CAMERA_LIMITS.PAN_Y_MAX
  );

  return { ...state, tx, ty };
}

/**
 * Apply pointer tilt/orbit delta (pixels -> degrees) and clamp within readable 3D limits.
 * Dragging up (dy < 0) increases tabletop tilt (rotateX); dragging right (dx > 0) orbits clockwise (rotateY).
 * @param {ReturnType<typeof createBoardCameraState>} state
 * @param {number} dx
 * @param {number} dy
 * @param {typeof BOARD_CAMERA_LIMITS} [limits]
 */
export function applyTiltDelta(state, dx, dy, limits = BOARD_CAMERA_LIMITS) {
  const safeDx = Number.isFinite(dx) ? dx : 0;
  const safeDy = Number.isFinite(dy) ? dy : 0;
  const sensX = Number.isFinite(limits?.SENSITIVITY_TILT_X)
    ? limits.SENSITIVITY_TILT_X
    : BOARD_CAMERA_LIMITS.SENSITIVITY_TILT_X;
  const sensY = Number.isFinite(limits?.SENSITIVITY_ORBIT_Y)
    ? limits.SENSITIVITY_ORBIT_Y
    : BOARD_CAMERA_LIMITS.SENSITIVITY_ORBIT_Y;

  const rx = clamp(
    state.rx - safeDy * sensX,
    limits?.TILT_X_MIN ?? BOARD_CAMERA_LIMITS.TILT_X_MIN,
    limits?.TILT_X_MAX ?? BOARD_CAMERA_LIMITS.TILT_X_MAX
  );
  const ry = clamp(
    state.ry + safeDx * sensY,
    limits?.ORBIT_Y_MIN ?? BOARD_CAMERA_LIMITS.ORBIT_Y_MIN,
    limits?.ORBIT_Y_MAX ?? BOARD_CAMERA_LIMITS.ORBIT_Y_MAX
  );

  return { ...state, rx, ry };
}

/**
 * Apply a relative zoom delta to the board scale and clamp into [ZOOM_MIN, ZOOM_MAX].
 * @param {ReturnType<typeof createBoardCameraState>} state
 * @param {number} deltaScale
 * @param {typeof BOARD_CAMERA_LIMITS} [limits]
 */
export function applyZoomDelta(state, deltaScale, limits = BOARD_CAMERA_LIMITS) {
  const safeDelta = Number.isFinite(deltaScale) ? deltaScale : 0;
  const minZoom = limits?.ZOOM_MIN ?? BOARD_CAMERA_LIMITS.ZOOM_MIN;
  const maxZoom = limits?.ZOOM_MAX ?? BOARD_CAMERA_LIMITS.ZOOM_MAX;
  const baseScale = Number.isFinite(state?.scale) ? state.scale : (state?.defaultScale ?? BOARD_CAMERA_PRESETS.desktop.defaultScale);
  const scale = clamp(baseScale + safeDelta, minZoom, maxZoom);
  return { ...state, scale };
}

/**
 * Set an explicit board zoom scale clamped into [ZOOM_MIN, ZOOM_MAX].
 * @param {ReturnType<typeof createBoardCameraState>} state
 * @param {number} targetScale
 * @param {typeof BOARD_CAMERA_LIMITS} [limits]
 */
export function setCameraZoom(state, targetScale, limits = BOARD_CAMERA_LIMITS) {
  const minZoom = limits?.ZOOM_MIN ?? BOARD_CAMERA_LIMITS.ZOOM_MIN;
  const maxZoom = limits?.ZOOM_MAX ?? BOARD_CAMERA_LIMITS.ZOOM_MAX;
  const fallback = state?.defaultScale ?? BOARD_CAMERA_PRESETS.desktop.defaultScale;
  const raw = Number.isFinite(targetScale) ? targetScale : fallback;
  const scale = clamp(raw, minZoom, maxZoom);
  return { ...state, scale };
}

/**
 * Check whether the board camera has been moved, tilted, or zoomed away from its default view.
 * @param {ReturnType<typeof createBoardCameraState>} state
 * @param {number} [epsilon]
 * @returns {boolean}
 */
export function isCameraModified(state, epsilon = BOARD_CAMERA_LIMITS.MODIFIED_EPSILON) {
  if (!state) return false;
  const eps = Number.isFinite(epsilon) && epsilon >= 0 ? epsilon : BOARD_CAMERA_LIMITS.MODIFIED_EPSILON;
  const zoomEps = BOARD_CAMERA_LIMITS.ZOOM_EPSILON;
  const currentScale = Number.isFinite(state.scale) ? state.scale : state.defaultScale;
  return (
    Math.abs(state.tx) > eps ||
    Math.abs(state.ty) > eps ||
    Math.abs(state.rx - state.defaultRx) > eps ||
    Math.abs(state.ry) > eps ||
    Math.abs(currentScale - state.defaultScale) > zoomEps
  );
}

/**
 * Reset camera pan, tilt, and zoom back to the current breakpoint defaults.
 * Preserves the selected drag mode ('rotate' | 'pan').
 * @param {ReturnType<typeof createBoardCameraState>} state
 */
export function resetCamera(state) {
  return {
    ...state,
    tx: 0,
    ty: 0,
    rx: state.defaultRx,
    ry: 0,
    scale: state.defaultScale
  };
}

/**
 * Update responsive defaults (e.g. on viewport resize across breakpoints).
 * If the camera is unmodified, rx and scale track the new defaults cleanly.
 * @param {ReturnType<typeof createBoardCameraState>} state
 * @param {{ defaultRx?: number, defaultScale?: number }} nextDefaults
 */
export function updateCameraDefaults(state, { defaultRx, defaultScale } = {}) {
  const wasModified = isCameraModified(state);
  const nextDefaultRx = clamp(
    Number.isFinite(defaultRx) ? defaultRx : state.defaultRx,
    BOARD_CAMERA_LIMITS.TILT_X_MIN,
    BOARD_CAMERA_LIMITS.TILT_X_MAX
  );
  const nextDefaultScale = Number.isFinite(defaultScale) && defaultScale > 0
    ? defaultScale
    : state.defaultScale;
  const currentScale = Number.isFinite(state.scale) ? state.scale : nextDefaultScale;

  return {
    ...state,
    defaultRx: nextDefaultRx,
    defaultScale: nextDefaultScale,
    rx: wasModified
      ? clamp(state.rx, BOARD_CAMERA_LIMITS.TILT_X_MIN, BOARD_CAMERA_LIMITS.TILT_X_MAX)
      : nextDefaultRx,
    scale: wasModified
      ? clamp(currentScale, BOARD_CAMERA_LIMITS.ZOOM_MIN, BOARD_CAMERA_LIMITS.ZOOM_MAX)
      : nextDefaultScale
  };
}
