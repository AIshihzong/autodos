# Capture: todos.dev (clean-room, visitor view only)

Captured 2026-11-09 from the public site https://todos.dev and its public docs (/docs, /docs/todos).
Only what a visitor can see was used: screenshots, visible text, layout. No page source, scripts or assets were read or copied.

## What the product is
A task-driven workspace where a human and several AI coding agents work together.

## Observed features
- **Chief conversation**: you talk to one orchestrating agent; it splits a request into several todos, assigns them to agents with roles (frontend/backend/devops...), reports progress, asks for approval to ship.
- **Kanban board** with four columns: Backlog / In progress / Needs you / Done, each with a count and an empty-state line ("Nothing waiting on you"). Cards: title, `#number`, labels (feature, bug, infra, mobile), relative time, agent avatar.
- **Todo phases**: To Do, Queued, Planning, Confirm (gate), Building, Review (gate), Done, Failed, Closed. "Plan first" pauses at Confirm; "Run now" goes straight to Building. Dragging into Done completes.
- **Parallel runs**, each in its own git worktree/branch; per-machine concurrency limit; overflow waits in Queued.
- **Agents**: name, runtime (built-in or external CLI such as Claude Code, Codex...), model, role description.
- **Schedules**: todos that rerun on a rule.
- **Usage**: per-run duration / tokens / cost.
- **MCP server** so outside agents can read/write the board.
- **Shell**: icon rail sidebar (⌘B), search/command palette (⌘K, tabs for All/Tasks/Topics), settings (⌘,), light/dark theme toggle, language switch, desktop app download.
- Visual: dark near-black UI, thin borders, rounded panels, blue accent, colored status dots per column (gray, blue, orange, green), mono wordmark.

## Screens
- `home-hero.jpg` - landing hero
- `home-workspace-demo.jpg` - in-page demo of chat + kanban

## Deliberately NOT reproduced
Name, logo/wordmark, copy, icons, integration logos, pricing, cloud machines, team accounts.
