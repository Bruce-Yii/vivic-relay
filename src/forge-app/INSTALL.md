# VIVIC Relay and Context Card for Jira — installation and test guide

> **Production 2.17.0** includes VIVIC Relay and Context Card. Earlier builds were
> tested from both entry points on the demo site. A separate installation
> on a second site using the distribution link is still pending.

## First run after installation

1. Open any issue you can read. In **More actions** choose **VIVIC Relay meeting**.
   If your site also has test builds, choose the entry without a development or staging suffix.
2. Select **Try read-only example** and **Interrupt with a correction**.
   Compare the superseded 25% plan with the current Android 5% plan under **What changed**.
   The example uses your Jira evidence. It never posts a comment or changes the issue.
3. Click **What’s blocking us?** and compare the answer with the visible issue links.
   An empty list cannot establish approval. **Exit example** clears both turns.
4. To switch issues, open **VIVIC Relay** in project navigation and pick another work item.
   The project page lists up to 50 visible open items. Use the issue action for other items.

See the [full meeting walkthrough](RELAY-TEST.md) for optional voice input and write tests.

## Verify a fresh installation

Use a separate Jira site where you have permission to install apps. Start from
the distribution link, select **Get app**, check the target site and review the
permissions. Record the version shown in app management. Upgrading an existing
installation or switching Forge environments does not exercise first install.

Choose an open test issue with a visible blocking link. Note the assignee,
blocker key and comment count in Jira. Repeat steps 1–3 above from both entry
points on that issue. Check that the current scope is Android at 5%, the blocker
matches Jira and the comment count stays unchanged after each run. Keep the
site and issue identifiers in private test notes. Run the
[two-person handoff](RELAY-TEST.md#two-person-handoff) separately.

## What this app does

Context Card reads a Jira issue and scores how ready it is to be worked on. It names
every missing piece of context, quotes the evidence from the issue fields, and asks the
questions that would close the gaps. The same logic is exposed in three places: a Jira
issue panel, a Rovo agent, and an MCP tool server.

The readiness score follows deterministic rules. In the Relay meeting window, you can
review a proposal against the issue and inspect a comment preview. The optional paired
desk can receive a generic audio category when you explicitly enable desk summaries.

## Before you start

| Requirement | Notes |
|---|---|
| A Jira Cloud site | Free sites from https://developer.atlassian.com/cloud/ are enough |
| Site admin rights on that site | Needed to install the app |
| A project with at least one issue | The issue does not need to be real |
| **Rovo enabled on the site** | **Required to install.** See the note below. |

### One build, one installation link

There is a single build and a single installation link: the issue panel, the Rovo agent, the
Rovo skill and the MCP server ship together. You do not need to edit the manifest or run any
Forge command — an earlier version of this guide told judges to strip the Rovo modules and
re-deploy, which does not work, because the app belongs to the submitter's account and a
judge cannot deploy it.

### If Rovo is not available on your site

The app declares `rovo:agent`, `rovo:skill` and `rovo:mcp`, and Atlassian refuses to install
an app whose modules the site cannot host. So a site without Rovo cannot install this app at
all — this is an Atlassian platform rule, not a choice this app made.

The Codegeist development sites are provisioned with Rovo Enterprise, and a standard Atlassian
Cloud trial may not have it. If installation fails, check the site permissions, Rovo availability and the exact error before retrying.

### What is and is not verified

Being explicit so nothing here surprises you.

| Claim | Status |
|---|---|
| Engine scores and gap detection | Verified against live Jira data: 0/100, 100/100, 66/100 on three real issues |
| Issue panel renders in Jira | Verified on a live site |
| Posting the card as a comment | Verified |
| Rovo agent answers and picks tools | Verified in Rovo chat on a live site |
| MCP tools appear in Rovo Studio | Declared in the manifest and deployed; Rovo Studio was not available on the test site, so this path was not exercised |

The scoring is deterministic: the same issue fields always produce the same card, so the
numbers in this guide are reproducible rather than illustrative. Two things can move a card
without any code change, and both are visible in the panel: the calendar, when an untouched
issue passes 14 days, and the comment count, which the *Urgent but undiscussed* hint reads.

## Step 1 — Install the app

1. Open the complete installation link supplied with the submission. The Atlassian listing is **Context Card for Jira**. Check that it says **For Jira**, then choose **Get app**.
2. Choose a Jira Cloud site you administer. After installation, look for **VIVIC Relay** in project navigation.
3. Review the requested scopes and click **Accept**.

The app requests only:

- **Read Jira work** — to read the issue fields it analyses.
- **Write Jira work** — to post a card or a reviewed proposal as a comment after confirmation.
- **App storage** — to track proposal fingerprints, acceptance times, temporary duplicate protection and short-lived voice pairing events. The meeting transcript is not stored in app storage.

The Forge backend declares no external fetch destinations. For Relay builds, start
with the [read-only example](RELAY-TEST.md) before trying any write operations.

## Step 2 — Verify the issue panel

1. Open **any** issue in your Jira project. Any key works — `PROJ-1` is only an example, so
   use whatever issue you already have.
2. Above the **Activity** panel, click the **Context Card** button.
3. The panel shows a readiness score out of 100, a verdict sentence, and a list of gaps.

The panel appears on any issue you can **edit**. Every Jira call runs as you (`asUser()`),
so the app can never show you an issue you could not already read — but Atlassian only
renders the issue-panel button for users with edit permission on that issue. If you can open
an issue but cannot edit it, the button will not appear; that is Jira's rule for issue panels,
not something this app controls.

Each gap shows three things: the Jira field it came from, a one-sentence explanation, and
the literal evidence — for example `Assignee: unassigned` or the actual text of the
summary. This is the core of the product: you can argue with the finding, not just the
conclusion.

### Try it on an issue with known problems

To see the panel at its most useful, open an issue that is missing information. Create one
if you have none:

1. Create an issue with the summary `Fix bug`, leave the description empty, leave it
   unassigned, and give it Highest priority.
2. Link it to another open issue: **More → Link → Blocks**, choosing the *is blocked by*
   direction so this issue is the blocked one.
3. Open the panel. It should score **0/100** and list *No owner*, *No description*,
   *Blocked by 1 unfinished issue* and *Summary does not name the work*.

   Without the blocking link it scores **22/100** and shows two blockers. The other
   gaps already cost 78 points in total. Adding the open blocker costs another 22.

4. Now create the opposite issue. To score 100/100 it needs **all** of these — miss one and
   the score drops, which is the app working correctly rather than a bug:

   | Field | Value |
   |---|---|
   | Summary | `Restore Safari 17 checkout for enterprise carts` |
   | Assignee | any user |
   | Description | a `Given / When / Then` block **plus** a sentence saying why, using `because` or `so that`, and at least 120 characters in total |
   | Labels or Components | at least one |
   | Original estimate | any value |
   | Due date | any date, **only needed if priority is High or Highest** |

   The two description conditions are the ones people miss. A `Given / When / Then` block
   on its own satisfies acceptance criteria but leaves the *No stated reason* hint, giving
   **96**. A short one also trips *Description is too thin to start from*, giving **89**.
   Adding `because` or `so that` in a sentence that pushes the description past 120
   characters clears both.

   If the priority is High or Highest, add a due date — otherwise the app reports
   *High priority with no date*, which costs another 11.

That contrast — zero versus 100 — is the fastest way to see what the app is doing.

### Post the card

Click **Post as comment**. The card appears on the issue's timeline as formatted ADF
content. This is the only action in the app that writes data, and it never edits your
fields.

## Step 3 — Verify the panel handles the boring cases

These are the cases that break naive apps. Each one is something you can actually reproduce:

- **An issue with an empty description** — leave the description blank on any issue. The
  panel reports *No description* with the evidence `Description: (empty)` instead of
  failing. This is the most common real-world case, and it is the one worth trying.
- **An issue where everything is filled in** — use the 100/100 issue from Step 2. The panel
  says "No context gaps" in one sentence. It does not manufacture advice to look useful.
- **An issue you cannot see** — the panel is not reachable at all, because every Jira call
  runs as you. Open an issue in a project you have no access to and Jira itself refuses,
  so there is nothing for the app to get wrong.

### What this does not test

The app stores nothing about your issues and makes no background calls, so there is no
state to inspect after the fact. The whole behaviour is visible in the panel.

## Step 4 — Verify the Rovo agent

1. Open Rovo chat (the **Chat** button in Jira's top bar).
2. Ask about an issue that exists on your site, using its real key:
   `Is <YOUR-KEY> ready to start?` — for example `Is PROJ-1 ready to start?` if your project
   key is `PROJ`.
3. The **Context Card Agent** answers with the verdict, the gaps with their evidence, and
   the questions to ask.

> The agent's conversation starters mention a sample key. If that issue does not exist on
> your site, the agent will correctly say it was not found — that is the tool working, not a
> failure. Type your own key instead.

Ask a follow-up that requires a different tool, for example `Why is it not ready?` — the
agent calls the gaps tool rather than repeating the first answer.

Ask `What should we ask the reporter?` — it returns ordered questions, each naming the
Jira field it fills.

The agent only reads unless you explicitly ask it to post. Its instructions forbid it from
inventing gaps, inventing issue keys, or claiming it changed a field.

> If the agent is not listed, open **Apps → Manage apps → Context Card** and check that the
> agent and its actions are enabled. Rovo must also be enabled on the site.

## Step 5 — Verify the MCP tools

The app exposes five tools through the `rovo:mcp` module: `read-context-card`,
`list-context-gaps`, `generate-follow-ups`, `post-context-card`, and
`audit-project-readiness`.

To check them from a custom agent in Rovo Studio, add the Context Card tools to that agent
and ask `Audit project <YOUR-PROJECT-KEY> for readiness`. The answer lists the scanned issue
count, the average readiness, how many issues are not ready, how many are unassigned, and
the worst offenders first.

> **Note on external MCP clients.** Connecting a third-party MCP client requires a site
> admin to enable external exposure first, under **Apps → Sites → Connected apps**. This
> is an Atlassian-side gate that every `rovo:mcp` app is subject to, not a limitation of
> this app. The in-product Rovo path above needs no such step and is the intended way to
> evaluate it.

## Troubleshooting

| Symptom | Cause and fix |
|---|---|
| No **Context Card** button on an issue | Atlassian only shows an issue-panel button to users who can **edit** that issue. Check your permission on it. If you can edit it and the button is still missing, open **Apps → Manage apps → Context Card** and confirm the app is enabled for this project. |
| Panel says "Context Card could not load" | Reopen the issue. If it persists, the app needs reinstalling — the message under the heading names the specific Jira error. |
| Rovo answers "I could not find that tool" | Rovo must be enabled on the site, and the agent must be enabled under **Apps → Manage apps → Context Card**. |
| Agent says the issue was not found | You named an issue that does not exist on this site. Use a key from your own project. |
| Score looks too high for a bad issue | The score is a fixed deduction per gap (blocker 22, risk 11, hint 4, floored at 0). It is arithmetic, not a judgement — the gap list is the real output. |

## How to read the score

| Band | Range | Meaning |
|---|---|---|
| Ready to start | 80–100 | An engineer could pick this up without asking anything. |
| Needs work | 50–79 | It can start, but expect rework. |
| Not ready | 0–49 | Starting now means guessing. |

The weights are constants in `src/core/engine.js` (`SEVERITY_WEIGHT`), so anyone can audit
or change them.

## Uninstall

**Jira settings → Apps → Manage apps → Context Card → Uninstall.** Nothing persists: the
app stores no issue content.
