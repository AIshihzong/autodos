# Check: Crewboard vs. todos.dev (clean-room)

Checked 2026-11-09. Each expectation comes from `capture/notes.md` (what a visitor can see on todos.dev and its public docs). Status is **met**, **partly met** or **not in scope**.

| # | Expectation from the original | Status | How it was checked |
|---|---|---|---|
| 1 | Talk to one orchestrating agent that splits a request into parallel todos and assigns them by role | met | `npm test` (lead files 2 todos, 2 different agents); browser run with English and Chinese requests |
| 2 | Board with Backlog / In progress / Needs you / Done, counts and empty-state lines | met | Browser at 800px and 375px; desktop screenshots `desktop-standalone.png`, `desktop-attached.png` |
| 3 | Cards show title, `#number`, labels, relative time, agent avatar | met | Browser screenshot, desktop screenshot |
| 4 | Phases To Do → Queued → Planning → Confirm → Building → Review → Done, plus Failed / Closed | met | `npm test` (plan-first todo: confirm gate, revision returns to gate, confirm, review, done) |
| 5 | A reply at a gate triggers a revision turn | met | `npm test`; Claude sessions are resumed with `--resume` |
| 6 | Parallel runs, concurrency limit, overflow waits in Queued | met | Settings → Parallel todos; runner queue (`server/runner.js`) |
| 7 | Each todo in its own git worktree and branch; Done merges | met | `npm test` (worktree created, change merged into main checkout, worktree removed); manual run in a scratch repo |
| 8 | Real external agent runtimes | met | Real Claude Code run: todo #104 created `hello.txt` in its worktree, 10.4 s, 147k input tokens, $0.16, reported in Usage |
| 9 | Drag a card to Done to finish it; refused while running | met | `npm test` |
| 10 | Live progress of a running agent | met | Browser: streamed output in the todo drawer |
| 11 | Agents with role, runtime, model | met | Agents page |
| 12 | Schedules that rerun work | partly met | Interval-based schedules (every N minutes); no calendar/cron rules |
| 13 | Usage: duration, tokens, cost | met | Usage page with 14-day chart and per-agent table |
| 14 | MCP server for outside agents | met | stdio JSON-RPC session: initialize, tools/list, list_todos, create_todo |
| 15 | ⌘K search/command palette, ⌘B sidebar, ⌘, settings, theme and language switch | met | Browser |
| 16 | Works on a phone | met | Browser at 375×812: bottom nav, Chat/Board switch, swipeable columns |
| 17 | Desktop app | met | Electron launched twice (own server and attached to a running one), screenshots saved here |
| 18 | Teams, accounts, cloud machines, hosted git, 30 SaaS connections, pricing | not in scope | Local single-user app by design |
| 19 | AI reviewer at gates, per-agent memory, secrets vault | not in scope | Candidates for a next round |

## Deliberate differences
Own name (Crewboard), own icon and icon set, teal accent instead of blue, own copy, English + Chinese UI. No code, assets or text from the original were used.

## Known limits
- Codex runs are not resumed between turns; the conversation is passed in the prompt instead.
- Merge conflicts on Done abort the merge and keep the todo in Review with the error; there is no automatic conflict resolution turn.
- The desktop app is unsigned; `npm run dist:mac` builds a .dmg that macOS will warn about until it is signed.

## Cross-review by Codex (2026-11-09)
Codex CLI (read-only) reviewed the code: `checks/codex-review.md` (10 findings: 4 high, 5 medium, 1 low). All 10 were verified and fixed, plus one more found while setting up the review (newer Codex removed `--full-auto`, so Codex-run todos would have failed). Codex then rechecked the fixes (`checks/codex-recheck.md`) and raised 3 follow-up issues and 3 partial fixes; those were fixed too, except one by design: a project folder that is not a git repository is edited in place (there is nothing to make a worktree from). Test suite grew from 6 to 9 end-to-end tests, all passing.
