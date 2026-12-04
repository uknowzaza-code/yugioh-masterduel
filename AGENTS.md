# AGENTS.md — yugioh-masterduel

Short, stable team reference. Keep changes minimal so all agents share a cached prefix.

## Commands

- Full engine test suite: `npm test` (runs `node tests/engine.test.js`)
- Feature test suites: `node --test tests/boardCamera.test.js tests/hologram3d.test.js tests/vfxAudioUiBoost.test.js`
- Syntax check (ESM): `node --check <file.js>`

## Lane Owners

- `@camera`: `public/js/boardCameraState.js`, `public/js/boardCamera.js`
- `@api`: `server.js`, `public/js/cardArt.js`, `public/js/cardCutout.js`
- `@ui`: `public/index.html`, `public/css/styles.css`, `public/js/app.js`
- `@vfx`: `public/js/vfx3dCanvas.js`, `public/js/summonCinematics.js`, `public/js/cardAnimations.js`, `public/js/audioEngine.js`
- `@tests`: `tests/**`
- `@carbon-verifier`: read-only verifier across all lanes (8 GATES)

## Key Repo Invariants

- **CSS**: Zero `backdrop-filter` and zero `transition: all` in `public/css/styles.css`.
- **Card Animations**: Preserve `const opp = newState.players[oppIdx];` and `const TURN_BANNER_DURATION_MS = 1500;` in `public/js/cardAnimations.js`.
- **VFX Particle Caps**: Active particle count must stay `<= 260` on PC (`1440px`) and `<= 120` on Mobile (`390px`); `prefers-reduced-motion: reduce` spawns `0` effects/particles.
- **Art Proxy**: `/api/card-art/:passcode` validates `/^\d{4,10}$/` against `images.ygoprodeck.com` with timeout/AbortController, `image/*` content-type check, and bounded cache.

## THE TEAM NEVER

- Never push, deploy, merge, or tag.
- Never install packages or edit `package-lock.json`.
- Never touch `.env`, `secrets/`, or `migrations/`.
- Never delete a test or weaken an assertion to go green.
- Never edit outside your assigned `OWNS` lane or claim done without command output.
- Never remove a worker without the user's explicit **yes**.
