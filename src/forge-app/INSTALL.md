# VIVIC Relay and Context Card for Jira — installation and test guide

> **Production 2.42.0** supports direct lookup by work item key and manual meeting turns in the same window.
> The existing demo site has Relay installed. Independent installation on a second site remains unverified.

## Install from the competition entry

1. A site administrator opens the complete distribution link supplied with the
   submission. The public source repository does not include this private link.
2. Check for **Context Card for Jira** and **For Jira**. Choose **Get app**,
   select the intended Jira Cloud site and review the permissions below.
3. After installation, open a work item or the **VIVIC Relay** project page. You can preview the correction before selecting a work item. Checking live Jira evidence requires a readable work item.
   For an empty project, follow the setup steps below. No Forge CLI or local audio setup is needed.

## Starting with an empty project

Open **VIVIC Relay** in the project navigation. Choose **Preview without a work item**, then **Interrupt with a correction**. Compare the original 25% plan with the revised 5% Android plan. **Local preview** shows the wording only. No issue is created and no Jira evidence is shown.

Select **Choose a work item** to check the current sample against Jira. The sample stays read-only. You can also select **Exit example** to clear it.

If you have a work item, enter its key
and select **Open**. This works independently of the recent list. Use a key from the current project. If Relay cannot verify your key, the current meeting stays open and the entry remains editable. Before you open the first item, **Create in Jira** also stays available. An error can mean that Jira is slow or the item is unavailable to your account.
If you have no work items, **Create in Jira** opens Jira’s own form. Cancel to leave Jira unchanged.
Only submit that form if you intend to create a real work item. When the form returns one item, Relay uses your Jira access to
check that it belongs to the current project. Verify the suggested key and select **Open**.
If the lookup fails or you created multiple items, enter the key yourself. You can also
use **More actions → VIVIC Relay meeting** directly from the new item.
If creation is unavailable, ask a project member for an existing key you can read.

## First run after installation

1. Open any issue you can read. In **More actions** choose **VIVIC Relay meeting**.
   Use the work item’s **•••** beside Share. The separate app actions menu opens the Context Card panel. In Chinese Jira, choose **更多操作 → VIVIC Relay meeting**. If multiple environments appear, select the entry without a development or staging suffix.
2. Select **Try read-only example** and **Interrupt with a correction**.
   Compare the superseded 25% plan with the current Android 5% plan under **What changed**.
   The example uses your Jira evidence. It never posts a comment or changes the issue.
3. Click **What’s blocking us?** and compare the answer with the visible issue links.
   An empty list cannot establish approval. **Exit example** clears both turns.
4. To switch issues, open **VIVIC Relay** in project navigation and pick another work item.
   The project page lists up to 50 visible open items. Enter a key directly for older items. If the tab is hidden, open **More**.
   If the page stays on loading bars, open the issue action in step 1 and retry
   the project page later. Record the two outcomes separately.

**If the decision arrives in pieces**, add “Both platforms at 25%”, “Wait, Android only at 5%. Hold iOS.” and “Stop if errors reach 1%.” separately in an empty meeting. Choose **Check turns 2 + 3** to check both original statements together. Questions and acknowledgments can intervene. The meeting recognizes common English and Chinese release phrases with a percentage and a separate stop condition. If it misses a phrase or you have competing limits, restate the whole plan as a single correction. Keep it within 400 characters. Stop at the preview for a read-only test.

**Testing alone?** Follow [one-person verification](RELAY-TEST.md#one-person-verification).
You can finish the installation check without a second account or a Jira write.
Record the two entry points and unchanged comment count. A readback only
confirms what was posted. For [live acceptance](RELAY-TEST.md#two-person-handoff),
assign the issue to a different person **before** posting. Both people must
be able to see the same issue and blocking links. Assigning someone after
the post changes the evidence and requires a new review.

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
| Jira Cloud site and an administrator | The administrator installs the app once. |
| A project with a readable open issue | Use a test issue with a visible blocking link for the walkthrough. |
| Permission to add comments | Required only for an authorized write test. |
| A second assigned person | Required for an acceptance, optional for a readback. |
| Rovo access | Needed to test the Rovo agent. Installation without Rovo has not been verified. |

### One build, one installation link

The distribution includes Relay, the Context Card panel, the Rovo agent, skill and MCP tools.
If your site rejects the bundled Rovo modules, you cannot install this app
by choosing a different link. All modules ship together.
If installation fails, record the error and the site's available products and permissions.
Do not edit the app manifest to work around an installation failure.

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

## Step 1 — Review permissions

- **Read Jira work** — to read the issue fields it analyses.
- **Write Jira work** — to post a card or a reviewed proposal as a comment after confirmation.
- **App storage** — to track proposal fingerprints, submission request times, acceptance times, temporary duplicate protection and short-lived voice pairing events. The meeting transcript is not stored in app storage.

The Forge backend declares no external fetch destinations. For Relay builds, start
with the [read-only example](RELAY-TEST.md) before trying any write operations.

## Step 2 — Verify the issue panel

1. Open **any** issue in your Jira project. Any key works — `PROJ-1` is only an example, so
   use whatever issue you already have.
2. Above the **Activity** panel, click the **Context Card** button.
3. The panel shows a readiness score out of 100, a verdict sentence, and a list of gaps.

If the panel is missing, check your issue permissions and whether the app is
enabled for the project. The issue action and the panel are separate entry points.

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

On an authorized test issue, **Post as comment** writes the readiness card to Jira.
A confirmed Relay proposal also creates a Jira comment. Neither action changes
the issue fields. Skip both writes during a read-only walkthrough.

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

While an active meeting is visible, Relay periodically checks the issue again.
Forge storage holds proposal fingerprints, submission request times and acceptance times. The proposed
text is read back from the latest Jira comment.

## Step 4 — Verify the Rovo agent

1. Open Rovo chat (the **Chat** button in Jira's top bar).
2. Ask about an issue that exists on your site, using its real key:
   `Is <YOUR-KEY> ready to start?` — for example `Is PROJ-1 ready to start?` if your project
   key is `PROJ`.
3. The **VIVIC Relay** answers with the verdict, the gaps with their evidence, and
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
| No **Context Card** button on an issue | Check issue permissions. If the button is still missing, open **Apps → Manage apps → Context Card** and confirm the app is enabled for this project. |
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

**Jira settings → Apps → Manage apps → Context Card → Uninstall.** Review any posted Jira comments separately. Uninstalling Relay is not a cleanup procedure for those comments.
