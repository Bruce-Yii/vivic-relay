> Historical Context Card regression fixture. The issue keys below belong to historical test data. Use the [Relay walkthrough](../../docs/RELAY-DEMO.md) to record the current product.

# Demo video script — Context Card for Jira

For the video editor to cut. Target **3:50**, hard ceiling 5:00 (judges are not required to watch past
five minutes). English voice-over. All screen actions are listed in order, so the recording
can be done in one pass and cut afterwards.

## Recording checklist (do this before recording)

- The three demo issues already exist on `example.atlassian.net` and were scored by the
  engine against the live site:

  | Role | Score | Band | Current key |
  |---|---|---|---|
  | hero | 0/100 | not-ready | read from `video-assets/on-screen-text.json` |
  | contrast | 100/100 | ready | read from `video-assets/on-screen-text.json` |
  | halfway | 66/100 | needs-work | read from `video-assets/on-screen-text.json` |

  **The keys are deliberately not written here.** Jira never reuses a key, so every reseed
  produces a new set — what was MOBL-67 became MOBL-71 after one cleanup. `video-assets/` is
  regenerated from the live payloads, and `on-screen-text.json` is the authoritative list:

  ```
  node scripts/make-video-assets.mjs <seed-result.json>
  ```

  `DEMO-DATA.md` is the recipe the issues were modelled on (PROJ-142/101/200), not a record of
  the site. **Record against `video-assets/`.**
- Rovo enabled; Context Card Agent visible in Rovo chat.
- Browser zoom 110% so text is readable after compression.
- Close every other tab, notification, and personal bookmark.
- Record at 1920×1080. Do not record the Atlassian admin console.

### How to refer to the issues in the voice-over

Say "the hero issue", "the clean one", "the halfway one" — not the key. The key is visible on
screen anyway, and a voice-over that reads a key aloud breaks the moment the data is reseeded.
The captions in `captions.srt` follow the same rule except where the blocker is named, because
"Blocked by MOBL-70" is the evidence being shown.

## Shot list

### 0:00–0:20 — The problem

**Visual:** the hero issue open in Jira. Cursor rests on the summary `Fix bug`.

**Voice-over:**

> This is a Jira issue. It has a title, a priority, and a status. It looks like work.
> It is not. Nobody owns it, there is no description, and nothing says what "done" means.
> An engineer will open this, stare at it, and go ask three people what it actually is.
>
> That hour is the most expensive hour in software, and it never shows up in a report.

### 0:20–0:35 — Introducing the app

**Visual:** Click the **Context Card** button above Activity. Panel renders.

**Voice-over:**

> Context Card reads the issue and answers the question a required field cannot: can you
> actually start this?

**Visual:** Slow push-in on the score: `0/100 — Not ready`.

**Voice-over:**

> Zero out of one hundred. Three blockers, two risks, and three hints. And then it tells you
> exactly why.

> **Recording note:** the counts come from `video-assets/hero-card.txt`, generated from the
> live site. The hero issue reads 3 blockers · 2 risks · 3 hints because it is freshly
> created and has no staleness gap. An issue untouched for 14+ days reads 3 · 3 · 3. The
> score is 0/100 either way — re-read the counts off `hero-card.txt` before recording.

### 0:35–1:30 — The evidence trail (the core of the demo)

**Visual:** Scroll the gap list slowly. Pause on each of the first three.

**Voice-over:**

> Every single one cites the field it came from and the literal evidence.
>
> No owner — the Assignee field is unassigned.
>
> No description — the field is empty, so there is no statement of the problem.
>
> Blocked by the payment-SDK issue, which is still open. Starting now means building on a moving
> target.
>
> And the summary, "Fix bug", does not name the work, so the summary alone tells a reader
> nothing about what changes or where.

**Visual:** Scroll to "Ask before starting". Hover the first question.

**Voice-over:**

> Then the part that actually unblocks the team: the questions, in order, each one naming the
> Jira field it fills. Can we start before the SDK upgrade lands. Who owns it. What is the current
> behaviour and what should it become.
>
> That is a standup agenda, generated from the ticket in under a second.

### 1:30–1:50 — The contrast (proves it is not a linter that cries wolf)

**Visual:** Open the clean issue. Click **Context Card**. Panel shows `100/100 — Ready to start`
and "No context gaps".

**Voice-over:**

> Here is the same app on an issue that is actually ready. One hundred out of one hundred,
> and one sentence: no context gaps. It does not invent problems to look useful. If it flags
> something, there is something there. That is the difference between a review and a linter:
> a review is allowed to say this is fine.

### 1:50–2:20 — Write it back

**Visual:** Return to the hero issue. Click **Post as comment**. Scroll the comment into view.

**Voice-over:**

> One click posts the whole card back to the issue as a comment, so the review lives where the
> discussion already is — not in a dashboard nobody opens.
>
> This is the only thing the app writes. It never edits your fields. Fixing the issue stays a
> human decision.

### 2:20–3:05 — The agent and the MCP tools

**Visual:** Open Rovo chat. Type: `Is the hero issue ready to start?` Agent answers.

**Voice-over:**

> The same engine is available as a Rovo agent, so you can ask in chat instead of opening a
> panel. Every finding it reports comes from the engine, so it has nothing to invent.

**Visual:** Follow-up: `What should we ask the reporter?`

**Voice-over:**

> It picks a different tool for a different question rather than repeating itself.

**Visual:** Then: `Audit the project for readiness`. Result shows average and worst-first list.

**Voice-over:**

> And the MCP tools go wider: audit a whole project, worst first, with a count of how many
> issues are not ready and how many have no owner. That is a sprint-triage sweep in one
> sentence.

**Visual:** Optional cut — Rovo Studio showing the five Context Card tools listed.

**Voice-over:**

> Five tools exposed over MCP, so any custom agent can use them.

### 3:05–3:45 — Why it is built this way

**Visual:** Cut to `src/core/engine.js` showing `SEVERITY_WEIGHT`, then the test run output
showing `pass 418`.

**Voice-over:**

> One design decision explains everything else: the analysis uses no language model. That is
> a choice, not a limitation.
>
> It installs with no API key, it gives the same answer for the same fields, and issue
> content never leaves Atlassian — the app declares zero external network access.
>
> The scoring is plain arithmetic with published weights, so anyone can audit it. The core is
> pure functions with four hundred eighteen tests, and everything runs as the signed-in
> user, so it can never show you an issue you could not already open.
>
> Context Card. Built on Forge, for the moment before the work starts.

## Notes for the editor

- **Do not speed up the panel render.** It is fast, and that is a selling point.
- **Keep the score on screen for at least 3 seconds** when it first appears.
- **Caption the three tool names** (`read-context-card`, `list-context-gaps`,
  `audit-project-readiness`) when they appear, in monospace.
- **Re-time the captions to this script.** `video-assets/captions.srt` is generated by
  `scripts/make-video-assets.mjs` from a fixed cue list, so it still matches the previous
  narration. The wording and timings in this file are the source of truth.
- If the run exceeds 4:30, cut the Rovo Studio tool-list shot first, then the the clean issue
  contrast shot — but never cut the evidence trail, that is the product.
- The video must be **public** on YouTube, not unlisted. The rules say publicly visible.

## One-line description for the YouTube description box

```
Context Card for Jira scores how ready an issue is to be worked on, quotes the evidence for
every missing piece of context, and asks the questions that unblock it. Built on Atlassian
Forge with a Rovo agent and MCP tools. No language model, no external network access.
```



