# TASKS

## Status (2026-11-27)

Started 2026-11-27. A two-way CRM sync (webhooks, retries, reconciliation) as an independent
open-source project with a demo that runs in the browser. It is embedded in the user's portfolio
(https://portfolio.doctorwilddoctorwild.workers.dev), so its CSP allows that site in
frame-ancestors.

### Done and verified

- Engine (`packages/engine`), simulator and apps (`packages/sim`), ten safeguards, six invariants.
- 45 tests pass (`npm test`, about 3 s), including a check that README numbers match the proof.
- `data/proof.json`: 2,000/2,000 runs keep every invariant; with each safeguard off (300 runs):
  echo 299, idempotent create 295, fresh reads 147, catch-up 78, field merge 66, conditional writes
  28, one-per-deal 21, backoff 18, signatures 0 (+1% requests), dedupe 0 (+3%).
- Demo page (`apps/web`): row-aligned CRM and boards with the signal-box strip and moving
  messages, nine break buttons, a guided run ("Watch it handle five failures"), safeguard switches
  that change the live engine, a plain-words log with HTTP detail behind a toggle, the proof
  table, and "How a change gets across". Checked by eye at 1440 and 390; the smoke test
  (`apps/web/scripts/smoke.mjs`) passes against the dev server at both sizes.
- README, ARCHITECTURE.md, docs (solution design, acceptance criteria mapped to test names,
  runbook), `docs/images/demo.png`, CI workflow (lint, typecheck, tests, proof regenerate and
  compare, build, smoke), `npm run replay`. Lint clean, production build OK.

- 2026-11-27, later: the page was rewritten for non-technical visitors, as if for a client: a brief,
  plain status, "What happens if…?" situations with outcomes in plain words, a "Needs your
  decision" box (a renamed board status, fixed by choosing the matching status), the test results
  as plain reliability findings, and the technical detail in "For engineers". Log messages and
  protection names are plain words now (proof regenerated; same numbers).

### Not done

- Public at github.com/CheePheng/Bothways, CI green; deployed at
  https://bothways.doctorwilddoctorwild.workers.dev.

### Next

1. With the user's OK: they create the empty public repo CheePheng/Bothways; commit, push, check
   CI; deploy; set `REPO_URL`; redeploy.
2. Portfolio: an Integrations tab (or section) for Bothways with a thumbnail, and a CV line.
3. Later ideas: replay a failing seed from the proof table inside the demo; associations (contacts,
   companies) with parent-before-child ordering; a server runner on a Durable Object.
