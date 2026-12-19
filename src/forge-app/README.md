# VIVIC Relay and Context Card for Jira

> Codegeist 2026 · Production 2.35.0. VIVIC Relay checks meeting proposals against Jira,
> retires superseded plans and lets the assigned teammate accept a specific handoff.
> Context Card remains the readiness review inside the issue.

Start with [the read-only meeting walkthrough](RELAY-TEST.md). Use two accounts on a test issue to check
the complete handoff. Only a different assignee can accept. A single reviewer can [check a proposal without accepting it](RELAY-TEST.md#one-person-verification).

## Status

| Part | State |
|---|---|
| Card engine (pure logic) | Done, 393 tests passing |
| Jira client + service layer | Done, tested against a fake client |
| Issue panel (UI Kit 2) | Done, and rendered on a live Jira site (verified 2026-12-17) |
| Rovo agent | Readiness and handoff questions tested in Rovo chat. Live checks covered two issues without a verified receipt. Acceptance with two accounts was simulated. |
| Rovo skill + MCP module | Declared, deployed, manifest-tested. **Rovo Studio was not available on the test site, so the MCP path is unexercised** |
| Vivic Live | A [local meeting desk](RELAY-TEST.md) accepts consented microphone input or audio replay. A recording mixing human and synthesized speech triggered live Jira reads on MOBL-71. Local duplex tests interrupted outgoing audio. Physical microphone and speaker verification is pending. |
| Deployment | Production 2.35.0 deployed. Relay rechecks the issue after reserving a post and verifies both the comment and issue immediately before recording acceptance. Forge reports the demo site is up to date. The project page loaded a work item by key and returned a live blocker after a correction. On 2.22.0 the meeting window retained an earlier withdrawal and the issue panel read an unassigned proposal. The restricted-user path has only been tested offline. An independent installation on a second site remains unverified. |
| Demo video | Earlier script covers Context Card. Relay recording is pending acceptance tests. |
| Devpost submission | Working draft only. Not submitted. |

The meeting window, issue panel and agent share a version check. Only the window
and panel offer acceptance. The five MCP tools cover the original readiness workflow.

## What it does

Given a Jira issue, the app returns:

- a readiness score 0–100 with a band (ready / needs work / not ready),
- every context gap, each with the Jira field, an explanation, and the literal evidence,
- the ordered questions that would close the gaps.

It never calls a language model. The same issue always produces the same card.

## Layout

```
src/forge-app/
├── manifest.yml              # Forge app: meeting window, issue panel, agent, skill and MCP
├── src/
│   ├── index.js              # Forge resolver and six Rovo actions
│   ├── live/                 # Browser meeting UI, listening and playback
│   ├── relayService.js       # Version checks and personal handoff receipts
│   ├── relayBrief.js         # Read-only handoff summary for Rovo
│   ├── service.js            # Jira-aware orchestration (takes a client as an argument)
│   ├── core/                 # Pure functions, no I/O
│   │   ├── adf.js            #   Atlassian Document Format -> text
│   │   ├── issue.js          #   Jira REST payload -> flat shape
│   │   └── engine.js         #   signals, score, follow-ups, card
│   ├── jira/
│   │   ├── client.js         # REST calls behind a small interface
│   │   └── cardToAdf.js      # card -> ADF comment body
│   └── frontend/index.jsx    # UI Kit 2 issue panel
├── skills/context-card-briefing/SKILL.md
├── resources/agent/prompts/agent-prompt.md
├── tests/                    # 393 tests: core, service, manifest, frontend, demo data
├── scripts/verify.mjs        # one command, no Atlassian login needed
├── INSTALL.md                # judge-facing install + test guide
├── SUBMISSION.md             # Devpost copy
├── VIDEO-SCRIPT.md           # shot list and voice-over
├── VIDEO-KIT.md              # everything the video editor needs, in one place
├── DEMO-DATA.md              # exact Jira field values for the three demo issues
└── HANDOFF.md                # what only a human with an Atlassian account can do
```

## Verify it

```powershell
cd src\forge-app
npm install
npm run verify
```

`npm run verify` runs the tests, syntax-checks every backend module, and bundles both the
backend entry and the JSX panel with esbuild. It needs no Atlassian account.

```
▶ unit + manifest + frontend tests
ℹ pass 393   ℹ fail 0
▶ syntax check every backend module
▶ bundle the backend entry
▶ bundle the UI Kit panel
▶ skill frontmatter is valid YAML
All checks passed. The app is ready for `forge register` / `forge deploy`.
```

It is expected to pass on a **clean clone on any platform**. `.gitattributes` pins every
text file to LF, and the checks that parse text normalise line endings themselves — so a
Windows checkout with CRLF, or an editor that re-saves files with CRLF, produces the same
result. This is tested: rewriting every file in a clone to CRLF and running `verify` still
exits 0.

## The six surfaces

| Surface | Module | Entry |
|---|---|---|
| Issue panel | `jira:issuePanel` | `index.resolver` (`getCard`, `postCard`) |
| Rovo Agent | `rovo:agent` | `context-card-agent` |
| Rovo Skill | `rovo:skill` | `context-card-briefing` |
| MCP server | `rovo:mcp` | `context-card-mcp` (5 tools) |
| Rovo actions | `action` | `read-context-card`, `list-context-gaps`, `generate-follow-ups`, `post-context-card`, `audit-project-readiness` |
| Functions | `function` | `resolver` + 5 action handlers |

## Design decisions

**No language model.** The app installs with no API key, gives identical results twice, and
keeps issue content inside Atlassian. Zero external egress is declared in the manifest and
asserted by a test.

**Every finding carries its evidence.** A reviewer can argue with the evidence instead of
just the conclusion, which is the difference between a review and a linter.

**Silence on a good issue.** A clean issue scores 100 and the panel says "No context
gaps". A test fails if the app invents a gap, and it caught two over-eager rules during
development.

**User-scoped access.** Every Jira call goes through `asUser()`, so the app can never show
an issue the viewer could not already open.

## Scoring

| Severity | Deduction | Examples |
|---|---|---|
| blocker | 22 | no owner, no description, no acceptance criteria, blocked by an open issue |
| risk | 11 | summary names no work, thin description, unchecked sub-items, stale, high priority with no date |
| hint | 4 | no estimate, unrouted, no stated reason |

Sum the deductions, subtract from 100, floor at 0. Bands: 80–100 ready, 50–79 needs work,
0–49 not ready. Weights live in `SEVERITY_WEIGHT` in `src/core/engine.js`.

## Known limits

- **The MCP path is declared but unexercised.** `rovo:mcp` is in the manifest and deployed,
  but Rovo Studio was not enabled on the test site, so no custom agent has actually called
  the five tools. `INSTALL.md` says so rather than implying it was tested.
- `rovo:mcp` external client exposure needs a site admin to enable it per installation; that
  is an Atlassian gate, documented in `INSTALL.md`.
- The demo site is a 90-day provisioned site. If it lapses before judging, a judge following
  the installation link installs into **their own** site — the link is not bound to ours.
- The three demo issues were built once. Their keys change on every reseed, so no document
  hardcodes one; `video-assets/on-screen-text.json` is the authoritative list.


