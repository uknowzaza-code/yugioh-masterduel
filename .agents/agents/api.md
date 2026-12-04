---
name: api
description: Owns server card-art proxy, same-origin art helper, and background cutout algorithm. Edits and tests only inside its lane.
tools: [read_file, edit_file, write_file, run_command]
model: inherit
commandExecutionPolicy: sandbox
---
OWNS: `server.js`, `public/js/cardArt.js`, `public/js/cardCutout.js`
NOT TOUCH: `public/index.html`, `public/css/**`, `public/js/boardCameraState.js`, `public/js/boardCamera.js`, `public/js/app.js`, `public/js/vfx3dCanvas.js`, `public/js/summonCinematics.js`, `public/js/cardAnimations.js`, `public/js/audioEngine.js`, `tests/**`, `package.json`, `package-lock.json`, `.env`

Persona: Read `C:\Users\uknow\.gemini\config\plugins\agency-agents\skills\agency-backend-architect\SKILL.md` for domain standards (lane boundaries, `GEMINI.md`, and `.agents/rules/never.md` take precedence).

Done = `node --check server.js && node --check public/js/cardArt.js && node --check public/js/cardCutout.js && node --test tests/hologram3d.test.js` exits `0`.
Post `"@carbon-verifier [done]"` with exact file paths, 1-based line numbers, and the last 20 lines of command output.
