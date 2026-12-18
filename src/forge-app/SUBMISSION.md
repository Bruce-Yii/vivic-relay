# Submission preparation

See the [team roadmap](../../ROADMAP.md) for release gates. Run npm run verify locally (387 tests plus documentation checks).

Context Card deductions per signal

- blocker 22
- risk 11
- hint 4

Historical Context Card documentation fixture. The placeholder below is deliberately inactive.

`https://developer.atlassian.com/console/install/REDACTED`

## Why this is different

The honest answer starts with what already exists. Atlassian's Marketplace ships several
issue-quality apps, and at least two of them already give a Jira issue a deterministic 0–100
score with a findings list. So "we score tickets" is not the difference. These three are.

**It answers a decision, not a completeness percentage.** The output is one question — could
an engineer start this right now? — and the weights follow that question rather than field
coverage. Nobody owning the issue is a blocker that deducts 22; a missing estimate is a hint
that deducts 4, because a team that does not estimate is not blocked by an empty estimate.
A score built from "which fields are empty" cannot tell those two apart. The arithmetic is
public: a blocker deducts 22, a risk 11, a hint 4, floored at 0, and the weights are constants
in one file if a team wants a different standard.

**Every finding arrives with the question that closes it.** A recommendation says "add an
owner". A question says "Who owns PROJ-142? — fills Assignee", ordered by severity, so the
gap list turns into a standup agenda instead of a complaint. Each gap also quotes the field it
came from: "No owner — Assignee: unassigned", not "completeness 43%". You can argue with the
evidence; you cannot argue with a percentage.

**The same engine answers in chat, not only on a panel.** The panel, the Rovo agent and the
five MCP tools call one implementation and return one object, so a team lead can ask "is this
ready?" in Rovo chat, a custom agent can audit a whole project through MCP, and an external
MCP client can do the same. The quality apps on the Marketplace are panels and background
audits; none of them expose the judgement as tools another agent can call.

**No language model, on purpose.** It is a constraint we chose, and it buys three things an
LLM scorer cannot offer. It installs with no API key, so a judge can install it and see
exactly what the video showed. It returns the same card for the same fields — no sampling,
no drift. And issue content never leaves Atlassian: the manifest declares zero external
egress, and a test asserts it.

Two things do move a card even when its description stays the same. As the calendar
advances, an issue can become stale after 14 days. A human comment can change the
*Urgent but undiscussed* signal. Generated cards and Relay proposals are excluded
from that discussion count so posting a proposal cannot stand in for a teammate's reply.

**The rules judge; the agent only talks.** Because every gap comes from a deterministic
engine with its evidence attached, an LLM agent can call it without inventing anything. The
Rovo agent's prompt is mostly prohibitions — never invent a gap, never invent an issue key,
never claim you changed a field — and the same five tools are exposed over MCP, so a custom
agent or an external client can audit a project and get the worst issues first, each with the
gap that holds it back.

**One engine, three surfaces, one card.** The panel, the Rovo agent and the MCP tools call
the same code and return the same object: a title plus typed blocks, capped at four. What a
judge sees in the panel is what an agent receives over MCP and what lands on the issue as a
comment.

**It reads as you, and writes one thing.** Every Jira call goes through `asUser()`, so the app
can never surface an issue the viewer could not already open — which matters once the same
engine is reachable by an agent. The only thing it writes is the card as a comment, and only
when asked. Fixing the issue stays a human decision.

## How we built it

See the source and tests in this directory.
