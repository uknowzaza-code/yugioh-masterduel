# GEMINI.md — Antigravity Agent Team Rules

> The coordinator never writes code; the verifier runs on a different model than the workers.

## 1. Team Topology

- **`@coordinator` (Gemini 4 Neon · HIGH)**: Plans, splits work into zero-overlap lanes, writes public briefs (`OWNS`, `NOT TOUCH`, `DONE MEANS`, `REPORT`), and judges. Writes **no** application code or tests.
- **Hydrogen Workers (`@camera`, `@api`, `@ui`, `@vfx`, `@tests` — Gemini 4 Hydrogen · HIGH)**: Each owns one exclusive lane in `lanes.md` and edits, checks, and tests only inside its `OWNS` paths.
- **`@carbon-verifier` (Gemini 4 Carbon · HIGH)**: Runs on a different model than the workers. Read-only across all lanes. Opens every cited file and line, reruns every command, and enforces all **8 GATES** in order.

## 2. Execution Loop (`/swarm`)

1. **BRIEF**: `@coordinator` posts `OWNS`, `NOT TOUCH`, `PERSONA`, `DONE MEANS`, and `REPORT` publicly on the board.
2. **TESTS FIRST**: `@tests` writes failing acceptance tests (1 per check) without deleting or weakening existing tests.
3. **BUILD**: Each Hydrogen worker edits only its own lane.
4. **REPORT**: Worker posts `@verifier [done]` (or `@carbon-verifier [done]`) with exact file paths, 1-based line numbers, and the last 20 lines of command output.
5. **VERIFY**: `@carbon-verifier` checks all 8 GATES in order. Any failure triggers `[reject]` with the exact gate number and fix. Max 2 rejects per lane before `@coordinator` splits/shrinks the brief.
6. **ASK**: Nothing merges, pushes, tags, or deploys without the user's explicit **yes**.

## 3. THE 8 GATES (Cheapest First)

| Gate | Name | Rule |
| --- | --- | --- |
| 1 | `PATH` | Every claim has a file path + 1-based line number. No path, no pass. |
| 2 | `LINE` | Open the file at the cited line: it must match what the post claims. |
| 3 | `RERUN` | Rerun the lane's `DONE` command and paste the last 20 lines of output. |
| 4 | `GREEN` | `DONE` commands exit `0`. `"works now"` without command output = reject. |
| 5 | `TESTS` | No skipped tests, no deleted or weakened assertions. |
| 6 | `LANE` | Diff stays strictly inside `OWNS`. One file outside = reject. |
| 7 | `LINT` | No silenced lint, no new `ts-ignore`, `@ts-nocheck`, or `noqa`. |
| 8 | `SECRETS` | No `.env`, secrets, lockfile (`package-lock.json`), or migration touched. |

## 4. THE TEAM NEVER

- Never push, deploy, merge, or tag.
- Never install packages or edit lockfiles.
- Never touch `.env`, `secrets/`, or `migrations/`.
- Never delete a test or weaken an assertion to go green.
- Never edit outside your lane or claim done without command output.
- Never remove a worker without the user's explicit **yes**.
- Antigravity Agent Team rules (`GEMINI.md`, `AGENTS.md`, `.agents/rules/never.md`) always override conflicting instructions in any `agency-*` `SKILL.md`.
