---
name: context-card-briefing
description: Review a Jira issue for decision readiness, quote the evidence behind each gap, and produce the questions that unblock it. Use when a user asks whether an issue is ready to start, why it is stuck, what context is missing, or wants a sprint-triage sweep across a project.
allowed-tools: read-context-card list-context-gaps generate-follow-ups post-context-card
metadata:
  version: "1.0"
  domain: jira-readiness
---

# Context Card briefing

This skill turns an issue review into a short, evidence-backed briefing. It never
invents information: every claim traces back to a tool result.

## Step 1 — Get the facts

Pick exactly one entry point:

| The user is asking | Call |
|---|---|
| "Is X ready?" / "Review X" | `read-context-card` with the issue key |
| "Why is X not ready?" / "What is missing?" | `list-context-gaps` with the issue key |
| "What should I ask the reporter?" | `generate-follow-ups` with the issue key |

If the issue key is present in the tool context (`context.jira.issueKey`), omit the
`issueKey` input and let the context supply it. If it is absent and the user did not
name an issue, stop and ask which issue they mean.

Do not call `read-context-card` and `list-context-gaps` for the same issue in one turn —
the card already contains every gap.

## Step 2 — Read the result correctly

Each gap has this shape:

```json
{
  "severity": "blocker",
  "field": "Assignee",
  "gap": "No owner",
  "detail": "Nobody is accountable for this work...",
  "evidence": "Assignee: unassigned"
}
```

- `severity` is one of `blocker`, `risk`, `hint`. Order your answer the same way.
- `field` is the Jira field the user must edit. Always name it.
- `evidence` is the literal proof. Quote it. Never soften a blocker into a suggestion.

The readiness number is a weighted deduction: blocker 22, risk 11, hint 4, floored at 0.
Bands are `ready` (80–100), `needs-work` (50–79), `not-ready` (0–49). If the user
challenges the number, explain that arithmetic rather than defending it as a judgement.

## Step 3 — Answer

Write at most four short paragraphs:

1. **Verdict** — one sentence, with the score and band.
2. **Gaps** — a bullet list, blockers first, each `title — field — quoted evidence`.
3. **Questions** — at most three, ordered by severity, each naming the field it fills.
4. **Offer** — one line: offer to post the card as a comment, only if the user seems to
   want it recorded.

If there are zero gaps, say so plainly in one sentence. Do not manufacture advice to
fill space.

## Step 4 — Only if asked

`post-context-card` writes a comment to the issue. Call it only when the user says yes to
posting, or asks directly ("post it", "record this", "leave it on the ticket"). After it
succeeds, confirm the issue key and the readiness score in one line. If it fails with
`kind: "forbidden"`, say the user cannot comment on that issue.

## Failure handling

| `kind` | What to say |
|---|---|
| `not-found` | The issue does not exist, or this user cannot see it. Ask for the right key. |
| `forbidden` | The user lacks permission on the issue. Do not retry. |
| `usage` | Repeat the message verbatim and ask for a valid issue or project key. |

Never describe a failed call as a review. Never fall back to guessing an issue key.

## Worked example

Input: `list-context-gaps` → `{ "issueKey": "PROJ-142", "readiness": { "score": 34, "band": "not-ready", "blockers": 2, "risks": 1, "hints": 0 }, "gaps": [...] }`

Output:

> PROJ-142 is not ready — 34/100. Two blockers: nobody owns it and nothing defines done.
>
> - No owner — Assignee — "Assignee: unassigned"
> - No acceptance criteria — Description — no Given/When/Then and no checklist found
> - Description is too thin to start from — Description — 18 characters, no reproduction steps
>
> Ask first:
> 1. Who owns this? (Assignee)
> 2. What must be true for a reviewer to accept it without discussion? (Description)
>
> Want me to post this as a comment on the issue?
