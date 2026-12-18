# Demo data — exact field values

> **GENERATED FILE** — produced by `scripts/sync-demo-data.mjs` from `tests/demo-data.json`.
> Do not edit by hand. Change the JSON, then run `npm run sync-docs`.
>
> For whoever prepares the Jira site before recording. Type these values exactly.
>
> The video rests on a three-way contrast: **not-ready · ready · needs-work**. That only
> holds if the issues are built exactly as below. Described in prose, a "well-written
> issue" scores 89 instead of 100 — one unchecked checklist item costs 11 points — and
> the contrast shot falls apart.
>
> Every score below is computed by the engine at generation time and asserted by
> `tests/demo-data.test.js`, which also fails if this file drifts from the JSON.

## The three issues at a glance

| Issue | Score | Band | Role |
|---|---|---|---|
| `PROJ-142` | **0/100** | not-ready | The hero issue. The problem statement and the evidence trail. |
| `PROJ-101` | **100/100** | ready | The contrast. Proof the app does not invent problems. |
| `PROJ-200` | **66/100** | needs-work | The halfway issue. Proof the middle band is honest about "can start, but". |

Three bands, three different verdicts. That spread is what shows the scoring is
arithmetic rather than a threshold that always says "bad".

## PROJ-142 — 0/100 (not-ready)

The hero issue. The problem statement and the evidence trail.

| Field | Value |
|---|---|
| Summary | `Fix bug` |
| Description | _(leave empty)_ |
| Assignee | _(leave empty)_ |
| Priority | `Highest` |
| Due date | _(leave empty)_ |
| Labels | _(leave empty)_ |
| Components | _(leave empty)_ |
| Original estimate | _(leave empty)_ |
| Link | **is blocked by** `PROJ-88` (In Progress) |

Expected panel output: **0/100 — not-ready**, 3 blocker(s) · 3 risk(s) · 3 hint(s).

Gaps the app will report:

- **[blocker]** Blocked by 1 unfinished issue — PROJ-88 (Blocks, status In Progress)
- **[blocker]** No owner — Assignee: unassigned
- **[blocker]** No description — Description: (empty)
- **[risk]** High priority with no date — Priority: Highest; Due date: none
- **[risk]** Untouched for 44 days — Last updated 2026-11-01T09:00:00.000+0000
- **[risk]** Summary does not name the work — Summary: "Fix bug"
- **[hint]** Not routed to any area — Components: none; Labels: none
- **[hint]** Urgency needs clarification — Priority: Highest; Acceptance criteria: none; Discussion excluding generated posts: none found
- **[hint]** Not estimated — Original estimate: none

Verdict: *"PROJ-142 is not ready: 3 blocking gaps to close first."*

---

## PROJ-101 — 100/100 (ready)

The contrast. Proof the app does not invent problems.

| Field | Value |
|---|---|
| Summary | `Restore Safari 17 checkout for enterprise carts` |
| Description | _(leave empty)_ |
| Assignee | `Dana Whitfield` |
| Priority | `High` |
| Due date | `2026-12-19` |
| Labels | `checkout`, `safari` |
| Components | `Payments` |
| Original estimate | `4h` |

Description — paste exactly:

```
Reported by two enterprise customers after the release on 2026-12-09.
On Safari 17 the Pay now button stops responding once the cart is served from our CDN.

Given a user has items in the cart on Safari 17
When they press "Pay now"
Then the order confirmation screen loads within 2 seconds

Cause: the payment SDK upgrade drops the click handler when the page is served from our CDN.

- [x] Reproduce on Safari 17.4 with an enterprise cart
- [x] Confirm the SDK version in production
```

Expected panel output: **100/100 — ready**, 0 blocker(s) · 0 risk(s) · 0 hint(s).

The app reports **no gaps at all** and says so in one sentence.

Verdict: *"PROJ-101 is ready to pick up."*

---

## PROJ-200 — 66/100 (needs-work)

The halfway issue. Proof the middle band is honest about "can start, but".

| Field | Value |
|---|---|
| Summary | `Add retry to the webhook delivery worker` |
| Description | _(leave empty)_ |
| Assignee | `Priya Raman` |
| Priority | `Medium` |
| Due date | _(leave empty)_ |
| Labels | _(leave empty)_ |
| Components | _(leave empty)_ |
| Original estimate | _(leave empty)_ |

Description — paste exactly:

```
The delivery worker gives up after the first 5xx response and drops the event.
Events are lost silently and the customer never sees the failure.
The worker should retry the delivery with backoff and stop dropping events.
```

Expected panel output: **66/100 — needs-work**, 1 blocker(s) · 0 risk(s) · 3 hint(s).

Gaps the app will report:

- **[blocker]** No acceptance criteria — No "Given/When/Then", "acceptance criteria", or checklist found in the description
- **[hint]** Not routed to any area — Components: none; Labels: none
- **[hint]** Not estimated — Original estimate: none
- **[hint]** No stated reason — Description has 220 chars but no because/so that/goal phrasing

Verdict: *"PROJ-200 can start, but expects rework: 1 blocking gap still open."*

---

## PROJ-88 — the blocker

| Field | Value |
|---|---|
| Summary | `Upgrade payment SDK` |
| Status | **In Progress** |

Must not be Done, or the app correctly reports PROJ-142 as unblocked.

Link it from PROJ-142 as **blocks / is blocked by**, in the direction where PROJ-142 is
the one blocked. Getting the direction backwards makes the app report nothing — it
deliberately does not call an issue blocked when it is the one doing the blocking.

## Recording-day caveats

**The counts depend on how stale PROJ-142 is.** The staleness gap needs an `updated`
timestamp more than 14 days old. Jira updates that field on every edit, so:

- Created 14+ days before recording: 3 blockers · 3 risks · 3 hints.
- Created fresh on recording day: 3 blockers · **2** risks · 3 hints (no staleness gap).
- Either way the score is **0/100**.

Create PROJ-142 first and then leave it alone. If you must edit it, the score stays 0
but the "Untouched for N days" gap disappears — read the counts off the panel while
recording rather than quoting a fixed number.

**PROJ-101 needs every checkbox ticked.** One unchecked item drops it to 89 and adds an
"unchecked items" gap. This is the easiest way to break the contrast shot.

**PROJ-200 must not contain the words "acceptance criteria", "definition of done", or a
Given/When/Then block.** Any of them satisfies the acceptance check and pushes the score
into the ready band, contradicting the script. Likewise, do not add labels, components or
an estimate — each one removes a gap the script refers to.

## Verify before recording

```powershell
npm run verify
```

`tests/demo-data.test.js` rebuilds all three issues from the JSON this file was generated
from, asserts the scores above, and fails if this file has drifted from it.
