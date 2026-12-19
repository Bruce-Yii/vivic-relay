> Historical Context Card regression fixture. The issue keys below belong to historical test data. Use the [Relay walkthrough](../../docs/RELAY-DEMO.md) to record the current product.

# Video production kit

Everything the video editor needs to cut the ≤5-minute demo video, in one place. Nothing here has been
recorded yet — this is the material, not the footage.

Target **3:40**, hard ceiling **5:00**. English voice-over. The rules say judges are not
required to watch past five minutes, and the video must be **public** on YouTube.

---

## 1. What must exist before recording

The video shows the app working inside a real Jira. Everything below was verified on
`example.atlassian.net` on 2026-12-17 — this table is what was actually observed,
not a plan.

| # | Requirement | Status |
|---|---|---|
| 1 | App installed on a Jira site | ✅ `example.atlassian.net`, production v2.10.0, Runs on Atlassian eligible, `forge lint` clean |
| 2 | Rovo available on the site | ✅ "询问 Rovo" button visible in the Jira top bar |
| 3 | Demo issues built to spec | ✅ three issues on the live site; keys in `video-assets/on-screen-text.json` |
| 4 | Panel confirmed rendering on a real issue | ✅ verified 2026-12-17 — see the table below |

### What the panel actually showed (2026-12-17, live site)

| Issue | Score | Band | Counts | Evidence rows | Width | Clipped | Duplicate heading | Error flash on open |
|---|---|---|---|---|---|---|---|---|
| the hero issue | 0/100 | Not ready | 3/2/3 | 8 | 941px | no | 1 | **no** |
| the clean issue | 100/100 | Ready to start | 0/0/0 | 0 ("No context gaps") | 941px | no | 1 | **no** |
| the halfway issue | 66/100 | Needs work | 1/0/3 | 4 | 941px | no | 1 | **no** |

Each row matched the engine's offline computation for the same payload, item by item.

**Read the numbers off the panel on recording day anyway.** The hero issue's counts move
with staleness and with the comment count — both are honest readings of the issue, not
drift. Section 4 explains exactly which numbers can move and which cannot.

---

## 2. Files to hand over

| File | What it is | Who uses it |
|---|---|---|
| `VIDEO-SCRIPT.md` | Shot list with timings, voice-over, and editor notes | the video editor |
| `DEMO-DATA.md` | Exact Jira field values for the three demo issues | Whoever builds the data |
| `SUBMISSION.md` | Devpost copy, incl. the YouTube description line | Whoever submits |
| `INSTALL.md` | Judge-facing install + test walkthrough | Judges |
| Raw screen recording | 1920×1080, one pass, unedited | the video editor |

`DEMO-DATA.md` is generated from `tests/demo-data.json`. Its scores are computed by the
engine, not typed by hand, and a test fails if the file drifts from the JSON.

---

## 3. The three demo issues

`DEMO-DATA.md` is the **recipe** — the `PROJ-*` keys in it are the model the issues were
built from, not a record of the site. Jira never reuses a key, so the live issues have
different keys and every reseed produces new ones.

The `Issue` column holds the **recipe key** from `tests/demo-data.json`, because that is what
`tests/docs.test.js` binds these scores to — a hand-edited score in this table fails the
suite. The live keys are different and are in `video-assets/on-screen-text.json`.

| Issue (recipe) | Score | Band | What it proves in the video | Live key |
|---|---|---|---|---|
| `PROJ-142` | **0/100** | not-ready | The problem statement, and the evidence trail | `video-assets/on-screen-text.json` |
| `PROJ-101` | **100/100** | ready | The app does not invent problems | `video-assets/on-screen-text.json` |
| `PROJ-200` | **66/100** | needs-work | The middle band is honest about "can start, but" | `video-assets/on-screen-text.json` |

Three bands, three different verdicts. That spread is what shows the scoring is arithmetic
rather than a threshold that always says "bad".

The voice-over says the role names, never the keys — the key is on screen anyway, and a
narration that reads a key aloud breaks the moment the data is reseeded.

---

## 4. Numbers that appear in the video

Every figure the script quotes, and where it comes from. All are asserted by tests, so a
stale number fails the suite rather than reaching the video.

| Claim in the video | Value | Source |
|---|---|---|
| Hero issue score | `0/100` | engine, asserted in `demo-data.test.js` |
| Clean issue score | `100/100` | engine, asserted |
| Halfway issue score | `66/100` | engine, asserted |
| Test count | see `VIDEO-SCRIPT.md` | counted by importing the suite with `node:test` stubbed; bound by `docs.test.js` |
| Severity weights | blocker 22 / risk 11 / hint 4 | `SEVERITY_WEIGHT` in `src/core/engine.js` |
| External network calls | zero | `permissions.external.fetch.backend: []` |

**The test count is not written here on purpose.** It changes every time a test is added,
and a number in this file that no test binds is a number that will be wrong by the time the
video is cut. The voice-over reads it from `VIDEO-SCRIPT.md`, which `scripts/sync-test-count.mjs`
rewrites and `tests/docs.test.js` asserts. Read the number off the file on recording day.

### One number that is NOT fixed

The hero issue's gap counts depend on staleness:

- **3 blockers · 3 risks · 3 hints** if the hero issue is 14+ days old
- **3 blockers · 2 risks · 3 hints** if created fresh on the recording day

The score is 0/100 either way. **The second number also moves with the comment count**: the
*Urgent but undiscussed* hint requires zero comments, so clicking **Post as comment** and
reopening the panel clears one hint and raises the score. That is the app reading the issue
honestly, not drift — but it means the counts on screen must be read on the day, not
quoted from this file.

---

## 5. Recording settings

- **1920×1080**, one continuous pass, trim afterwards.
- Browser zoom **110%** so text survives compression.
- Close every other tab, notification, and personal bookmark.
- Do **not** record the Atlassian admin console.
- Do **not** speed up the panel render — it is fast, and that is a selling point.
- Keep the score on screen **at least 3 seconds** when it first appears.

## 6. Captions the editor must add

Three tool names in monospace when they appear:

```
read-context-card
list-context-gaps
audit-project-readiness
```

## 7. If the cut runs long

Cut in this order, and never cut the evidence trail — that is the product:

1. The Rovo Studio tool-list shot
2. The clean-issue contrast shot

---

## 8. YouTube description

```
Context Card for Jira scores how ready an issue is to be worked on, quotes the evidence for
every missing piece of context, and asks the questions that unblock it. Built on Atlassian
Forge with a Rovo agent and MCP tools. No language model, no external network access.
```

**Visibility must be Public.** Unlisted fails the rules: a judge following the link from a
logged-out browser is the case that matters.

---
