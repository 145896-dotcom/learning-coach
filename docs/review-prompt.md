# Code Review & Improvement Brief — Learning Coach

> Hand this whole document to the reviewing agent. It is self-contained.

## 0. What you are reviewing

**Project:** `learning-coach` — a "freshman multi-subject study coach" prototype for a Chinese university pilot. It is a small, self-contained web app where a student types their own attempt at a homework question, the system points at one concrete checkable detail in **their own words**, asks **one** question, and lets them correct it themselves. A 48-hour delayed retest measures whether the learning stuck.

**Repository:** https://github.com/145896-dotcom/learning-coach (private; you have it checked out locally)

**Language of the product:** Chinese (UI copy, question banks, docs). Code comments are mixed Chinese/English. Keep product copy Chinese; you may improve either.

## 1. Stack and hard constraints

| Item | Value |
| --- | --- |
| Runtime | Node.js **≥ 22.5** (uses built-in `node:sqlite`) |
| Dependencies | **Zero runtime npm dependencies.** No express, no React, no bundler, no build step. |
| Server | Native `node:http`. Entry `src/server.mjs`. |
| Database | SQLite via `node:sqlite` `DatabaseSync`, file `data/learning-coach.db` (git-ignored). Schema in `src/schema.sql`, additive migrations in `src/db.mjs`. |
| Frontend | Two static pages, vanilla ES modules: `public/index.html` + `public/app.js` (student), `public/staff.html` + `public/staff.js` (teacher/TA/admin). No framework, no transpiler. |
| Math rendering | KaTeX 0.16.11 vendored at `public/vendor/katex/` (offline, no CDN). |
| Tests | `npm test` → `node --test` (85 tests currently passing; CI in `.github/workflows/ci.yml` also runs a static state check and HTTP smoke). |
| OS | Developed on Windows; must also run on Linux (Docker image is provided in `deploy/`). |

**Rules for your changes:**

1. **Do not add runtime npm dependencies.** If you believe a dependency is unavoidable, stop and justify it explicitly with measured trade-offs before writing code.
2. **Do not introduce a build step.** The app must continue to start with `node src/server.mjs` and serve plain files.
3. **Schema migrations must be additive** (`ALTER TABLE ... ADD COLUMN` style, as in `ensureColumns`). Never drop or rename existing columns in a way that breaks an existing `data/learning-coach.db`.
4. **Do not commit `.env`, `data/*.db`, `data/demo-credentials.txt`, or `data/scraped/`.** They are git-ignored for good reasons.
5. **All existing tests must keep passing.** Add tests for anything you fix.
6. Prefer **small, reviewable diffs** over rewrites. If a rewrite is genuinely warranted, propose it first with a risk assessment.

## 2. How to run and explore

```bash
git clone <repo> && cd learning-coach
npm run seed        # creates data/learning-coach.db with demo data (no npm install needed)
cp .env.example .env   # optional: set AI_API_KEY; without it the app runs in rule-only mode
npm test            # 28 tests
npm start           # http://127.0.0.1:5178  (student)  /staff.html (staff)
```

Useful scripts:

- `npm run seed -- --force` — rebuild demo data (**destructive**, wipes imported question banks)
- `npm run reset` — drop and recreate the database
- `npm run backup` / `npm run restore` — SQLite file backup
- `npm run rotate-secrets` — regenerate all staff passwords
- `npm run generate -- --course <code> --topic "<syllabus>" --count 12 --kind choice` — AI-authored questions via DeepSeek
- `npm run scrape -- --source 408|japanese|...` — fetch third-party question banks
- `npm run import -- <file.json> [--publish]` — import a question pack

Staff demo accounts are in `data/demo-credentials.txt` after seeding.

## 3. Domain model you must not break

Read `README.md` first, then `src/domain/` and `src/routes/student.mjs`.

**Product invariants — violating any of these is a P0 bug, not a design opinion:**

1. **One question at a time.** The coach asks exactly one question per turn. It must never dump a list of hints.
2. **No answer before effort.** On the first submission the student sees an observation plus one question — never the correct answer, never the explanation, never the answer key.
3. **Reference answers only after a correction.** `revealFor()` in `src/routes/shared.mjs` is the single gate. The card appears only when `corrections.length > 0`.
4. **Retest never reveals anything.** `/api/student/retest/*` must not leak answers or explanations, at any stage.
5. **Grading hierarchy:** deterministic checker first (`choice`, `numeric`, `program` are graded by rule), AI only for rubric items that a rule cannot judge. The AI grader must cite the student's own words as evidence. If it cannot judge, the score is `pending` — **never guess**.
6. **Teacher spot-check is the calibration.** 10% of AI-graded work is sampled deterministically and re-judged by a teacher; the override rate is the quality metric.
7. **48-hour retest gate is enforced server-side**, not in the UI.
8. **Student input is never executed.** `src/domain/expression.mjs` is a hand-written parser for a tiny comparison language. There must be no `eval`, `new Function`, or `vm` anywhere near student input.
9. **Participant codes require a claim code.** `POST /api/student/session` with a seeded participant code (e.g. `E-T01`) must fail without the matching claim code; this was a real vulnerability that was fixed.
10. **Corpus data is layered, in this order:** answer overrides → blocklist → explanation backfill → explanation overrides. See `src/scripts/import.mjs`.

## 4. What I want from you

### 4.1 Review

Audit the codebase on these axes, **in this priority order**:

| Priority | Axis | What to look for |
| --- | --- | --- |
| P0 | **Correctness of domain logic** | Wrong verdicts from `src/domain/checker.mjs`; scoring denominators in `src/domain/scoring.mjs` and `stats.mjs`; retest timing edge cases in `retest.mjs`; group assignment determinism in `groups.mjs`; import/correction layering bugs |
| P0 | **Security** | Auth/session handling in `src/auth.mjs`; IDOR (can a learner read another learner's attempt by guessing an id?); CSRF; SQL injection; XSS in `public/app.js` (it builds HTML strings); prompt injection into the AI grader; rate-limit and AI-budget bypass; answer leakage through any endpoint |
| P1 | **Data integrity** | Idempotent seeding; migrations on an existing database; transaction boundaries (`transaction()` usage); partial-failure states during import |
| P1 | **Test coverage gaps** | Which invariants above have no regression test? Write the missing tests. |
| P2 | **Architecture** | `src/routes/student.mjs` is ~550 lines and mixes HTTP, persistence and orchestration. Propose a decomposition that keeps the zero-dependency constraint. |
| P2 | **Performance** | N+1 queries; payload sizes (the student bootstrap was 300 KB and is now 5.4 KB — check for the same mistake elsewhere); blocking AI calls |
| P2 | **Accessibility & UX polish** | Focus management, labels, heading order, contrast, mobile layout, empty states |
| P2 | **Encoding/i18n** | Chinese copy consistency; any mojibake risk; LaTeX rendering edge cases |

### 4.2 Improve

For the highest-value findings, **implement the fix**, not just a description. Suggested order:

1. Every P0.
2. Missing regression tests for the invariants in §3.
3. One or two P1/P2 improvements with clear user-visible benefit (e.g. payload, accessibility, error handling).

### 4.3 Deliverable format

Produce a single report, in this shape:

```markdown
## Findings
| # | Severity | Area | Location | Problem | Why it matters | Fix |
|---|---|---|---|---|---|---|
| 1 | P0 | security | src/routes/student.mjs:214 | ... | ... | ... |

## Changes made
For each change: what, why, files touched, how to verify (`npm test`, manual steps).

## Tests added
Name + what invariant it pins down.

## Not fixed (and why)
Items you deliberately left alone, with reasoning.

## Risks
Anything a reviewer should double-check before merging.
```

**Cite `file:line` for every finding.** A finding without a location is not actionable.

## 5. Known limitations — do NOT report these as new discoveries

These are deliberate, documented trade-offs. Reporting them adds noise:

- Single-process, single-instance; no clustering, no horizontal scaling.
- No TLS in the app itself; TLS is expected to terminate at a reverse proxy (`deploy/Caddyfile`).
- Demo data is fabricated and displayed behind a "演示模式" banner.
- Scraped question banks are third-party content with a licensing caveat documented in `docs/题库来源.md`. Do not attempt to re-scrape or redistribute them.
- KaTeX is loaded globally rather than lazily.
- The course list has no grouping or search yet (16 courses).
- The AI provider is DeepSeek's OpenAI-compatible endpoint; there is no multi-provider abstraction.
- Some `data/` JSON files are correction layers maintained by hand (`answer-overrides.json`, `question-blocklist.json`).

## 6. Definition of done

- [ ] `npm test` passes, with new tests covering any bug you fixed.
- [ ] `node src/server.mjs` starts cleanly on a fresh `npm run seed`.
- [ ] No new runtime dependencies; `package.json` `dependencies` stays empty.
- [ ] No secrets, databases, or scraped corpora added to git.
- [ ] A student can still complete: enter → attempt → one question → correction → reference answer → (after 48h) retest.
- [ ] A staff user can still: log in → publish a pack → review a spot-check → export CSV.
- [ ] The report in §4.3 is written.

## 7. Tone of the review

Be blunt about what is wrong. I would rather read "this endpoint leaks the answer, here is the 6-line fix" than praise. Skip the summary of what the project does well unless it changes a decision. If something is fine, say "OK" and move on.
