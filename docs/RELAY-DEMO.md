# Which release plan reaches the engineer?

Two-minute Jira walkthrough for one presenter. Use a disposable issue with a visible blocking link. Keep private names, account details and installation links out of frame. The [installation guide](../src/forge-app/INSTALL.md) explains why the app listing says **Context Card for Jira**.

## 0:00–0:30 · Interrupt the first plan

**On screen · Scripted example.** Open **VIVIC Relay** in a Jira project. Choose **Preview without a work item**. Hold on the 25% plan, then select **Interrupt with a correction**. Keep both versions in view.

> Imagine you're the engineer on call. You heard “both platforms at twenty-five percent.” Then someone interrupted. Android only, five percent. Hold iOS. Which instruction would you act on?

## 0:30–0:55 · Check the dependency

**On screen · Read-only Jira check.** Choose a work item, enter the test key and select **Open**. Ask **What’s blocking us?** Open the blocker and compare its key and status with Jira. Show that the preview contains only the correction. Exit the example.

> The two lines were scripted. This blocker comes from our Jira project. You can open the dependency and see why the release is waiting. Nothing has been posted.

## 0:55–1:30 · Set a stop condition

**On screen · Typed meeting.** Start with an empty transcript on the same issue. Add each line separately with **Add turn**. After the first line, select **Check this turn** and leave it unposted.

1. Both platforms at 25%.
2. Wait, Android only at 5%. Hold iOS.
3. Pause if errors reach 1%.

Select **Check turns 2 + 3**. Show the comparison and the complete comment preview. Stop if either the scope or threshold is wrong.

> Now we add a safeguard. Pause if errors reach one percent. The first draft is gone from the preview. The corrected scope and the stop condition travel together, and the meeting lead gets the last check.

## 1:30–2:00 · Trace the proposal

**With write permission on a disposable issue**, check the key and comment count. Select **Post proposal to** the named issue once. Open the comment in Jira, compare the wording and confirm the count increased by one. Reopen the meeting and use **Check latest handoff**. Show the same ID. If readback fails, inspect Jira before retrying.

> Here is the actual comment. The handoff points to that same version. The proposal is on record. The assignee still has to take responsibility, and release approval is a separate decision.

**Read-only ending.** Leave the preview unposted. In an empty meeting, open an existing handoff if available and label it as an earlier example. Otherwise end on the preview.

> This is what the engineer would receive. We stopped before posting, so the issue is unchanged.

Use only the ending supported by the recording. A simulated acceptance in the [offline kit](../demo/START-HERE.html) cannot establish that another person accepted in Jira. The [one-person checks](../src/forge-app/RELAY-TEST.md#one-person-verification) include a conflicting threshold and retry instructions.
