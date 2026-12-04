---
name: run-lane-checks
description: Repeatable syntax, test, and invariant verification commands for every lane in yugioh-masterduel.
---
# Run Lane Checks

Use these exact commands from the repo root (`C:\Users\uknow\.gemini\antigravity\scratch\yugioh-masterduel`) to verify each lane and paste the last 20 lines of output.

## Lane Commands

- **`@camera`**:
  ```powershell
  node --check public/js/boardCameraState.js; if ($LASTEXITCODE -eq 0) { node --check public/js/boardCamera.js }; if ($LASTEXITCODE -eq 0) { node --test tests/boardCamera.test.js }
  ```
- **`@api`**:
  ```powershell
  node --check server.js; if ($LASTEXITCODE -eq 0) { node --check public/js/cardArt.js }; if ($LASTEXITCODE -eq 0) { node --check public/js/cardCutout.js }; if ($LASTEXITCODE -eq 0) { node --test tests/hologram3d.test.js }
  ```
- **`@ui`**:
  ```powershell
  node --check public/js/app.js; if ($LASTEXITCODE -eq 0) { node --test tests/hologram3d.test.js }
  ```
- **`@vfx`**:
  ```powershell
  node --check public/js/vfx3dCanvas.js; if ($LASTEXITCODE -eq 0) { node --check public/js/summonCinematics.js }; if ($LASTEXITCODE -eq 0) { node --check public/js/cardAnimations.js }; if ($LASTEXITCODE -eq 0) { node --check public/js/audioEngine.js }; if ($LASTEXITCODE -eq 0) { node --test tests/vfxAudioUiBoost.test.js }
  ```
- **`@tests` / Full Verification (`@carbon-verifier`)**:
  ```powershell
  npm test; if ($LASTEXITCODE -eq 0) { node --test tests/boardCamera.test.js tests/hologram3d.test.js tests/vfxAudioUiBoost.test.js }
  ```

## Invariant Checks

- CSS guard (must return 0 matches):
  ```powershell
  Select-String -Path "public\css\styles.css" -Pattern "backdrop-filter|transition:\s*all"
  ```
- Diff lane boundary check:
  ```powershell
  git status --short
  ```
