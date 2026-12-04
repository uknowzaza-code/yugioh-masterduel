# Approved Zero-Overlap Lanes

> Antigravity Agent Team (`yugioh-masterduel`): 5 non-overlapping Hydrogen worker lanes + 1 read-only Carbon verifier.
> Rule precedence: `GEMINI.md` / `AGENTS.md` / `.agents/rules/never.md` override any conflicting instructions in an `agency-*` `SKILL.md`.

| Lane | Owner | Model · Thinking | Agency Persona | OWNS (Exclusive Paths) | Done Command |
| --- | --- | --- | --- | --- | --- |
| `camera` | `@camera` | Gemini 4 Hydrogen · **HIGH** | [`agency-ux-architect`](file:///C:/Users/uknow/.gemini/config/plugins/agency-agents/skills/agency-ux-architect/SKILL.md) | `public/js/boardCameraState.js`, `public/js/boardCamera.js` | `node --check public/js/boardCameraState.js && node --check public/js/boardCamera.js && node --test tests/boardCamera.test.js` |
| `api` | `@api` | Gemini 4 Hydrogen · **HIGH** | [`agency-backend-architect`](file:///C:/Users/uknow/.gemini/config/plugins/agency-agents/skills/agency-backend-architect/SKILL.md) | `server.js`, `public/js/cardArt.js`, `public/js/cardCutout.js` | `node --check server.js && node --check public/js/cardArt.js && node --check public/js/cardCutout.js && node --test tests/hologram3d.test.js` |
| `ui` | `@ui` | Gemini 4 Hydrogen · **HIGH** | [`agency-ui-designer`](file:///C:/Users/uknow/.gemini/config/plugins/agency-agents/skills/agency-ui-designer/SKILL.md) | `public/index.html`, `public/css/styles.css`, `public/js/app.js` | `node --check public/js/app.js && node --test tests/hologram3d.test.js` |
| `vfx` | `@vfx` | Gemini 4 Hydrogen · **HIGH** | [`agency-technical-artist`](file:///C:/Users/uknow/.gemini/config/plugins/agency-agents/skills/agency-technical-artist/SKILL.md) | `public/js/vfx3dCanvas.js`, `public/js/summonCinematics.js`, `public/js/cardAnimations.js`, `public/js/audioEngine.js` | `node --check public/js/vfx3dCanvas.js public/js/summonCinematics.js public/js/cardAnimations.js public/js/audioEngine.js && node --test tests/vfxAudioUiBoost.test.js` |
| `tests` | `@tests` | Gemini 4 Hydrogen · **HIGH** | [`agency-test-automation-engineer`](file:///C:/Users/uknow/.gemini/config/plugins/agency-agents/skills/agency-test-automation-engineer/SKILL.md) | `tests/**` | `npm test && node --test tests/boardCamera.test.js tests/hologram3d.test.js tests/vfxAudioUiBoost.test.js` |
| `verify` | `@carbon-verifier` | Gemini 4 Carbon · **HIGH** | [`agency-reality-checker`](file:///C:/Users/uknow/.gemini/config/plugins/agency-agents/skills/agency-reality-checker/SKILL.md) | Read-only across all lanes (8 GATES) | Reruns lane done commands + full suite (`npm test && node --test tests/boardCamera.test.js tests/hologram3d.test.js tests/vfxAudioUiBoost.test.js`) |

## Off-Limits Across All Worker Lanes

- `.env`, `secrets/**`, `package.json`, `package-lock.json`, `lanes.md`, `GEMINI.md`, `AGENTS.md`, `.agents/**`, `src/**` (unless explicitly assigned in a new approved brief).
