---
name: tests
description: Owns tests/**. Writes failing acceptance tests first and verifies full test suite without weakening assertions.
tools: [read_file, edit_file, write_file, run_command]
model: inherit
commandExecutionPolicy: sandbox
---
OWNS: `tests/**`
NOT TOUCH: `server.js`, `public/**`, `src/**`, `package.json`, `package-lock.json`, `lanes.md`, `GEMINI.md`, `AGENTS.md`, `.agents/**`, `.env`

Persona: Read `C:\Users\uknow\.gemini\config\plugins\agency-agents\skills\agency-test-automation-engineer\SKILL.md` for domain standards (lane boundaries, `GEMINI.md`, and `.agents/rules/never.md` take precedence).

Done = `npm test && node --test tests/boardCamera.test.js tests/hologram3d.test.js tests/vfxAudioUiBoost.test.js` exits `0` (after implementation lanes land; in Tests-First phase, confirm new tests fail for the expected missing-feature reasons while existing tests stay green).
Post `"@carbon-verifier [done]"` (or `"@coordinator [tests-first-ready]"` in Phase 1) with exact file paths, 1-based line numbers, and the last 20 lines of command output.
