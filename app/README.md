# Crewboard

A task board where you and your AI coding agents work together. Tell the **Lead** what you want; it splits the work into todos, assigns them to agents by role, runs them in parallel (each in its own git worktree), and stops at the two points where you decide: **Confirm** (approve a plan) and **Review** (accept and merge the change).

Runs as a local web app or as a desktop app (Electron). Agents run through the coding CLIs already on your machine: **Claude Code** (`claude`) and **Codex** (`codex`). Without either, a built-in **Demo** runtime simulates the work so you can try everything.

## Run it

```bash
npm install
npm run build && npm start        # web app at http://localhost:4747
npm run desktop                   # desktop app (reuses a running server, or starts its own)
npm run dev                       # development: API on :4747 + Vite on :5173 with hot reload
npm test                          # end-to-end server tests (demo runtime, real git)
npm run dist:mac                  # package a .dmg with electron-builder
```

Data lives in `~/.crewboard/` (`db.json`, per-todo `worktrees/`, `scratch/` for todos without a project). Set `CREWBOARD_DATA` to use another folder, `PORT` to change the web port.

## How a todo moves

| Phase | Column | What happens |
|---|---|---|
| To do | Backlog | Filed, not started |
| Queued | In progress | Waiting for a free slot (Settings → Parallel todos) |
| Planning | In progress | Agent reads the code and writes a plan (Plan first only, read-only) |
| Confirm | Needs you | Approve the plan, or reply to get a revised one |
| Building | In progress | Agent makes the change; output streams live |
| Review | Needs you | Accept with **Done** (merges the branch) or reply to request changes |
| Failed | Needs you | Retry, or reply with guidance |
| Done / Closed | Done | Finished or set aside; **Reopen** reruns it |

Drag cards between columns to start, stop or finish them. Say "ship it" / "合并吧" to the Lead to accept everything in Review.

## Quality gates

Between an agent's build turn and your Review, every change goes through:

1. **Checks** — the commands listed under Projects → *project* → Checks (Detect suggests them from `package.json`, `Cargo.toml`, `go.mod`, pytest config). If any fail, the author gets the output and a fix round, up to *Automatic fix rounds* (Settings), and may not weaken tests to pass. Results and output are shown on the todo.
2. **AI review** — a second agent reads the diff read-only and returns findings with severity. With the reviewer on *Use default*, Crewboard picks a different runtime than the author (Claude Code ↔ Codex). Obvious, safe fixes go back to the author automatically, then checks run again; the rest are listed for you.
3. **Budget** — each run has a time and dollar limit (Settings → Budget per run). Past either, the todo stops in Failed and says why; Retry or a reply starts a fresh budget.

**Project memory** (Projects → *project* → Memory): decisions you made and things you declined. Agents and the Lead read it before every turn. Any message you wrote in a todo can be saved there with one click.

## Projects and git

Add a folder under **Projects**. If it is a git repository, each todo gets branch `crewboard/todo-N` in its own worktree, each finished turn is committed there, Review shows the diff stat, and **Done** merges it into the branch your main checkout is on (or **Done without merging** leaves it on the branch). Plain folders are edited in place.

## Agents and runtimes

Each agent has a name, a role (used by the Lead to assign work), a runtime (`Claude Code`, `Codex`, `Demo`, or the default) and an optional model. Claude Code runs with `--permission-mode acceptEdits` by default; switch to `bypassPermissions` in Settings if agents need to run commands unattended. A Claude session is resumed on every revision, so replies keep their context.

## MCP

Let any agent read and update the board:

```bash
claude mcp add crewboard -- node /absolute/path/to/app/mcp/server.js
```

Tools: `list_todos`, `get_todo`, `create_todo`, `comment_todo`, `move_todo`, `ask_lead`. Set `CREWBOARD_URL` if the server is not on `http://127.0.0.1:4747`.

## Security

The server binds to `127.0.0.1` only, and refuses write requests that come from another web origin or are not JSON, so a web page you visit cannot start agents on your machine.

## Layout

```
server/   Node HTTP API, SSE events, todo lifecycle (runner.js), Lead (chief.js), runtimes, git worktrees
web/      React + Vite UI (board, Lead chat, todo drawer, ⌘K palette, agents, projects, schedules, usage, settings; EN/中文; light/dark)
desktop/  Electron main + preload (native folder picker, notifications, dock badge)
mcp/      stdio MCP server
```
