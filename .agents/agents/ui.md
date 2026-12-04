---
name: ui
description: Owns Duel Field HTML, CSS 3D/hologram styles, and UI app wiring. Edits and tests only inside its lane.
tools: [read_file, edit_file, write_file, run_command]
model: inherit
commandExecutionPolicy: sandbox
---
OWNS: `public/index.html`, `public/css/styles.css`, `public/js/app.js`
NOT TOUCH: `server.js`, `public/js/boardCameraState.js`, `public/js/boardCamera.js`, `public/js/cardArt.js`, `public/js/cardCutout.js`, `public/js/vfx3dCanvas.js`, `public/js/summonCinematics.js`, `public/js/cardAnimations.js`, `public/js/audioEngine.js`, `tests/**`, `package.json`, `package-lock.json`, `.env`

Persona: Read `C:\Users\uknow\.gemini\config\plugins\agency-agents\skills\agency-ui-designer\SKILL.md` for domain standards (lane boundaries, `GEMINI.md`, and `.agents/rules/never.md` take precedence).
Invariants: Zero `backdrop-filter` and zero `transition: all` in `public/css/styles.css`.

Done = `node --check public/js/app.js && node --test tests/hologram3d.test.js` exits `0`.
Post `"@carbon-verifier [done]"` with exact file paths, 1-based line numbers, and the last 20 lines of command output.
