# VIVIC Relay review

Follow the [two-minute Jira walkthrough](../../docs/RELAY-DEMO.md) and [installation instructions](INSTALL.md).
Use the link provided privately in the competition entry. The placeholder below is inactive.

## Why this is different

Issue-quality scores already exist. A release team needs to know which decision survived the meeting.
Relay keeps the previous plan visible for comparison, puts the correction in the comment preview,
and ties responsibility to a specific proposal. The author can inspect the Jira comment.
Only the eligible assignee can accept it. Live two-account verification remains open.

### Companion feature · Context Card

The panel, Rovo agent and MCP tools share a deterministic card with typed blocks capped at four.
The Forge backend fetch allowlist permits zero external egress and a test asserts it.
That constraint describes the Forge backend. Optional voice tooling runs separately.

Two things do move a card even without a description edit. Calendar time can make an issue stale.
The human comment count can change whether an urgent issue has been discussed.

The companion Context Card pairs a missing field with a question that closes it.
Its scoring weights are blocker 22, risk 11 and hint 4.

## How we built it

The meeting runs on Forge in Jira. See the [source](src/live/) and [tests](tests/).
Run npm run verify locally (410 tests plus documentation checks).

`https://developer.atlassian.com/console/install/REDACTED`
