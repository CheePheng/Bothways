# CLAUDE.md

Guidance for Claude Code sessions working on Bothways.

## Start here

Read `TASKS.md` (status, decisions, next steps) and keep it current. Design and reasons live in
`ARCHITECTURE.md`.

## What this project is

Bothways is a two-way sync between an invented sales CRM and invented project boards, and a
demo page where visitors break it on purpose (repeated, late or lost webhooks, lost answers,
busy or down apps, clashing edits, forged webhooks, crashes) and watch it recover. The engine
never does I/O itself: it yields effects, and a deterministic simulator runs them on a virtual
clock and network. Random runs check six invariants; `npm run proof` writes `data/proof.json`.

## Hard rules

- No hardcoded or invented results. Every number on the page comes from `data/proof.json`, which
  `npm run proof` generates and CI regenerates and compares.
- The engine (`packages/engine/src`) never reads the clock, randomness or the network directly
  (a test enforces this): all of it goes through effects.
- Both apps, all companies and people are fictional. Don't imitate a real product's name, look or
  API names.
- Docs present Bothways as an independent open-source project; keep personal context out of the
  repository.
- Ask the user before: deploying publicly, creating or pushing a GitHub repo, committing,
  creating paid resources, or setting secrets.

## Environment (Windows dev machine)

- Node 26, npm 11 workspaces, TypeScript 7. Run Vitest from PowerShell (Git Bash's `/c/...` path
  breaks it).
- wrangler is logged in to the user's Cloudflare account (free plan). Run it with
  `WRANGLER_SEND_METRICS=false`.
- Git pushes go through Git Credential Manager with `GCM_INTERACTIVE=never`; `gh` is not logged in.

## Commands

- `npm test`: unit, scripted and random-run tests (about 5 s).
- `npm run proof`: 2,000 random runs with every safeguard on, 300 with each one off; writes
  `data/proof.json` (about 2 minutes). `-- --runs 200` for a quick look that saves nothing.
- `npm run replay -- <seed> [--off <safeguard>] [--deal <text>]`: replays one random run with its
  history and prints the violations and each involved deal's story.
- `npm run dev` / `npm run build`: the demo page (`apps/web`). `npm run e2e -w @bothways/web -- <url>`
  drives a running copy at 1440 and 390 (every break button, back in step, no console errors).
- `npm run lint` (Biome: use `./node_modules/.bin/biome`, not `npx biome`), `npm run typecheck`.
- Deploy (after the user agrees): `cd apps/web && WRANGLER_SEND_METRICS=false npm run deploy`
  (static assets only, `wrangler.jsonc`).
