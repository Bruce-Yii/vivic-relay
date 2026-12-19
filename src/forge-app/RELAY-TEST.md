# VIVIC Relay · Jira meeting walkthrough

## Try a release decision without a microphone

If the recent list is empty or still loading, choose **Preview without a work item**. Select **Interrupt with a correction**. Under **What changed**, verify that Android at 5% replaces both platforms at 25%. Choose a readable work item. The latest turn is checked against its visible dependencies. No posting action should appear. Exit the example to begin your own meeting.

The installation page is titled **Context Card for Jira**. Choose **Get app**. Production 2.41.0 includes **VIVIC Relay** and **Try read-only example**. No audio setup, external API key or test comment is required.

1. In a Jira project open **VIVIC Relay** and choose a work item or enter its key and press **Open**. For a new project, see [Starting with an empty project](INSTALL.md#starting-with-an-empty-project). Alternatively open **VIVIC Relay meeting** under **More actions** on an issue. On narrow screens, look under **More** in the project navigation. Check the issue key before continuing. The first row of the list is a disabled prompt. Choosing another work item clears the current meeting.
2. Select **Try read-only example**. The two example statements are scripted. Jira supplies the visible issue status, assignment and blockers. The first proposal covers Android and iOS at 25%.
3. Select **Interrupt with a correction**. You can click while Jira is still checking. Under **What changed**, the superseded plan should be crossed out. The current proposal covers Android at 5% and holds iOS. Only that proposal should be in the comment preview. Posting is disabled throughout the example.
4. Ask **What’s blocking us?** or **Who owns it?**. Compare the answers with your work item. No visible blocker does not establish release approval. **Exit example** clears the sample turns. If a meeting is already in progress, finish it before starting an example.

In a live meeting, **Open** beside the issue key or a blocker opens its Jira page in a new tab. **Open comment** on a handoff takes you to the source comment. Return to the meeting and wait for the Jira check before acting. These links are absent from the offline simulation.

If someone edits a proposal comment in Jira, review and post a new proposal. Restoring the original text cannot make the edited comment eligible again. If the author retries the same withdrawal after losing the response, Relay checks access and confirms the existing withdrawal without posting another comment.

For a real proposal, enter your own text in a new meeting. Post only on an authorized test issue. A successful post is a Jira comment, not a deployment. If confirmation fails, inspect Jira comments before any retry. A two-minute reservation helps prevent duplicate submissions of the same version. If Jira identifies you as read-only before the reservation, an authorized teammate can review and post immediately. If the actual write fails, check Jira first and follow the retry message.

A correction entered while an acceptance is pending stays in the transcript. An acceptance already sent may still be recorded for the earlier version. Check Jira before retrying and review the new statement separately. Once the paired meeting receives a Vivic Live revision, check the handoff again. The recipient cannot accept the previously reviewed version or a proposal whose submission started at or before the revision, even if the first lookup was still loading. Legacy proposals without a timestamp are also hidden in this session. A fresh proposal started later can be reviewed. Both times come from Forge, so this check depends on when the signal arrives. The author can still withdraw it. A new session reads the actual Jira state.

## Long meetings and accepted handoffs

A meeting can hold 200 turns. If another statement arrives, Relay locks the old proposal and handoff. Wait for any pending Jira request and check its result. Use **Clear session** on the same issue. Your unsent typed correction stays in the draft. Restate any missing speech before reviewing the plan.

With a verified receipt open, choose **Who owns it?**. For an accepted proposal, check the comment number in the answer. Assignment alone does not prove acceptance.

## If Jira is slow

After eight seconds waiting for the initial Jira connection or work item list, **Retry connection** becomes available. You can leave the page open for the original result. Once in a meeting, a stalled read expires after 15 seconds. Refresh the evidence or check the proposal again. Posting and acceptance still wait for their original responses. Never repeat a write just because a read timed out.

## One-person verification

On the demo site we entered a 25% sandbox proposal in the issue action and corrected it to 5% with a 1% error limit. Only the correction was posted. The visible comment count went from one to two. The meeting read back the new comment. After the 2.26.0 upgrade, opening the same key from the project page returned the same ID and wording. Two additional typed turns there produced a corrected preview without a second post. The assignee was an application account, so this exercise stops before personal acceptance.

On 2.27.0, asking about blockers before checking the proposal and asking about ownership afterwards preserved the same comment and text on the demo site. Entering a correction removed the old action. A further question did not restore it. Both original comments remained. The assigned account was an app, so personal acceptance was unavailable.

Production 2.23.0 on the demo site passed step 1 from both entries with one visible Jira comment before and after the exercise. Both entries returned the same proposal ID in step 2. The issue panel showed the same wording as Jira and no acceptance button for an unassigned work item. An independent installation and acceptance by a second person still need verification.

1. Note the current comment count on an open test issue with a blocking link. Run the read-only steps above from **VIVIC Relay** in project navigation and again from **More actions** on the same issue. Compare the blocker key with Jira. Exit the example and verify the comment count is unchanged.
2. **Read an existing proposal.** In an empty meeting, choose **Check latest handoff**. If one is available, compare the comment ID and wording with Jira. Skip step 3. If none is available and you only have read access, stop here. The read-only exercise above is complete.
3. **Optional write test.** Use a disposable, unassigned issue where you are authorized to add a comment. Check the issue key and note its comment count. Exit the example before typing.
   * Enter “Both platforms at 25%”. Choose **Add turn** and **Check this turn**. Leave the first preview unposted.
   * Enter “Wait, Android only at 5%. Hold iOS.” Choose **Add turn**, then enter “Pause if errors reach 1%.” as a separate turn. Select **Check turns 2 + 3**. Both lines should appear in the preview, in order. The 25% plan stays in the comparison only. If Relay cannot match the two turns, restate the complete plan as one correction.
   * Optional read-only check in a fresh meeting. Enter “Both platforms at 25%.”, “Stop if errors reach 1%.”, “Android only at 5%. Hold iOS.” and “Pause if errors reach 2%.” separately. Only **Check turns 3 + 4** should remain. Compare the two versions. Add “Actually, stop if errors reach 3%.” The posting option should disappear until you restate the whole plan. Leave without posting.
   * For a read-only conflict check, add a second condition such as “Stop if errors reach 2%.” The preview must close. Restate the entire plan with its final limit before checking it again. Skip this optional step when continuing the three-turn posting test.
   * Choose **Post proposal to** followed by the issue key once. This posts a visible Jira comment and may notify watchers. Relay checks the indexed handoff automatically when the posted turn is current and no question is pending. Compare the ID and wording with the new comment in Jira. Choose **Check posted handoff** to check again. If verification fails, open the original comment before considering another post. A failed lookup does not undo a successful write. The count should increase by exactly one.
4. **Verify readback.** Reopen the same issue in a new meeting. Choose **Check latest handoff**. The same ID must appear without adding a comment. On your own unassigned proposal, no acceptance time or acceptance button should appear. Stop here. A different person assigned to the issue must accept their own handoff. Reassignment invalidates the earlier proposal.

## Meeting desk with browser echo cancellation

Run `./scripts/start-vivic.ps1 -Mode Desk` from the repository root. Pair the code on your selected issue and press Enter in the terminal. Open the printed loopback URL in a separate browser window. Keep Jira visible for spoken answers.

For a file, choose **Choose audio → Start replay**. For live English speech, obtain everyone's consent before ticking the box and choosing **Start microphone**. The desk checks echo cancellation before streaming. Click **Stop reply** or press **Esc** in the desk to discard the current spoken summary without ending the meeting. Use **Mute** for breaks. **End session** stops local input immediately. Then click **Disconnect** in Jira. A Jira disconnect alone is detected on the next connection check. Switching tabs silences Jira playback but leaves the paired microphone running.

The earlier direct sound-card mode has no browser echo cancellation. Use the desk for a live meeting. Only commands go to the Forge receiver. The default mode keeps Jira replies on the Jira page. For local interruption, select **Play interruptible summaries on the paired desk** in Jira. This lets the paired device retrieve one fixed category per verified question (app account, person, unassigned, clear, blocked or status). It plays bundled audio locally. No issue keys, names or free text are returned. The desk pauses on sustained speech and can resume after an acknowledgment. End the desk session to stop audio immediately, including when Jira is hidden. [Setup and test evidence](../../docs/RELAY-SPEECH-TEST.md).

## Pair a local Vivic Live sender

On the prepared Windows development machine, run `./scripts/start-vivic.ps1` from the repository root. Select an issue, expand **Connect Vivic Live**, enter the new sender code and choose **Connect live**. Wait for **Listening for Vivic commands**, then press Enter in the terminal. Keep the Jira tab visible. The default demonstration sends synthetic speech through local recognition. The Forge trigger accepts commands only. It cannot post a comment or accept work. Only the optional desk summary can return a fixed category. The signed-in page checks the issue on each question.

Check a readable issue with a visible blocker, then disconnect and repeat with a fresh code on a different issue. Choose issues from your own site. Compare the answers with each issue's current fields. The standalone offline review kit has no live connection. The optional microphone mode requires consent from everyone present. Press Ctrl+C in the terminal to stop capture, then disconnect the page. Closing the page alone does not stop the local microphone.

## Access and first run

Use a disposable issue on the Jira site where the app was installed.

After installation on a fresh site, open an issue from its project and check the meeting title and issue key. Verify the listed assignee and visible blockers against Jira, then repeat from the project page. Record the installed version, site, issue key and both outcomes. If the meeting action is missing, check the installed version and site permissions.

If Jira blocks local recognition, the meeting displays an explanation in place of **Start listening**. In an empty meeting, expand **Import a VIVIC meeting**. Select **release-decision.jsonl** from the extracted review ZIP. If the file picker is unavailable, open [the sample as text](https://raw.githubusercontent.com/Bruce-Yii/vivic-relay/main/demo/release-decision.jsonl), copy all five lines into **Or paste JSONL**, then choose **Import pasted turns**. While an import is pending you can choose **Discard import** to return to the meeting. Disconnect the live desk before importing a recorded session. Expect five turns and one selectable proposal. Check turn 2. The preview should show Android at 5%, iOS on hold and a pause at 1% errors. Add “Wait, cancel the rollout.” Verify that the preview disappears. No comment is needed.

## Live meeting window

From the project navigation open **VIVIC Relay** and select a recent open work item. Changing the issue clears the session and any pasted excerpt. Alternatively, open **VIVIC Relay meeting** under **More actions** on an issue. Issue actions always use the issue you opened. The project view shows up to 50 open issues.

Before typing, check **Jira evidence** for the issue status, assignee, visible blockers and last check time. This read sends the issue key alone. Refresh is automatic while the window is visible and active, roughly every 60–75 seconds after a successful read. It pauses after five idle minutes unless listening. Use **Refresh** to check sooner. With a verified handoff, start a refresh and immediately ask who owns the item. Compare the comment ID, plan and acceptance status with Jira. An acknowledgment must not clear the result. A correction must remove the old action even if the response arrives later. If another comment replaces the proposal, explicitly check the latest handoff before acting. A changed source or failed refresh withdraws the preview. Jira is checked again on submission.

1. Type "Both platforms at 25%" and choose **Add turn → Check this turn**. The resolver reads the current issue as you. The preview contains the proposal and one follow-up question. Only post on a test issue where you are authorized to comment.
2. Add "Okay" while the check is open. The preview should remain. Add "Wait, Android only at 5%". The old preview should disappear. Select this new turn, check the assignee and the visible blocking links, and compare the comment preview. A selected turn is quoted as entered, with no inferred owner or implied approval.
3. Optional voice path: after participants consent, choose English or Chinese. **Start listening** checks for browser support for on-device recognition. If offered, **Download speech pack** installs the browser language data only after your click. Start listening separately after installation. A missing browser capability or iframe policy may prevent recognition. No cloud speech fallback is used.
4. Interim words are tentative. Only completed turns reach the transcript. **Read check aloud** uses a local English voice and names the first blocker, counts the others and asks one follow-up question. Use it only if everyone listening may hear that issue key. A recognized interruption stops playback. Text can always be entered without recording. Stop listening and check the final turn before posting. Stopping discards unfinished speech. Hiding the window stops audio.
5. The local example under outputs/relay-room uses simulated Jira results. Run node scripts/build-meeting.mjs --demo from src/forge-app to rebuild it. For the Forge bundle, run node scripts/build-meeting.mjs before npm run verify. The compiled Forge bundle contains no sample project data.

## Two-person handoff

Use two human accounts that can see the same test issue and blocking links. A different view of the dependencies requires a fresh check. Assign it to the receiving teammate before the proposing teammate posts. The app never changes the assignment.

1. On an authorized test issue, the proposer checks the exact proposal and posts it. Compare the returned comment ID with the one in Jira. Verify that exactly one new comment appeared and that it contains only the final proposal. The proposer must have no acceptance action. If tracking is unavailable, inspect Jira before doing anything else. Do not post again to recover the receipt.
2. The second user opens an empty meeting for that issue or the Relay issue panel and chooses **Check latest handoff**. Confirm the comment ID, proposal, current assignee and blocking links. Previous versions of the app did not index proposals.
3. As the recipient, try **What’s blocking us?** before **Check latest handoff**, then **Who owns it?**. Wait for the check to finish and compare the comment ID and proposal again. Questions preserve the current handoff. A new proposal or correction removes the earlier action from this meeting. Only the assigned teammate who did not post the proposal should see **I accept this handoff**. This saves responsibility for this version in Forge. It does not authorize a rollout or post a Jira comment.
4. Both users should check again and see the same timestamp. Change the proposal or assignee on a test issue and check again. The old acceptance must not carry over. A newer comment, a different issue version, a visibility mismatch or a changed blocking link also requires a fresh review.
5. In the offline demo, choose **Simulate acceptance as Sam**. After simulating a new proposal, clear the session and check again. Reloading the page resets all simulated data.

## Withdraw a posted handoff

A correction in your local meeting retires the preview only. When a posted decision is no longer safe to follow, the author can explicitly withdraw it, even after someone has accepted it.

1. On a disposable test issue, open **Review earlier handoff** after a correction, or choose **Check latest handoff** in an empty meeting or the issue panel. Verify the original wording and comment ID. The assignee and observers have no withdrawal action unless they wrote that proposal.
2. Open **Withdraw this handoff**. Opening the confirmation does not change the record. To leave the version active, close the details or choose **Cancel** in the panel.
3. Only for a version intended for permanent retirement, confirm the withdrawal. The original comment remains in Jira. No additional comment is posted. An earlier acceptance is historical. A real withdrawal cannot be undone.
4. Have the other user refresh and verify that the prior version is no longer offered for acceptance. Even a stale open button must fail. Check the comment count and ask Rovo again. The retired proposal must no longer appear as current. To resume the handoff, review and post a new version.

### When Jira changes after the post

If you see **Outdated proposal**, compare the comment number with the latest Jira comment. Review its wording in Jira. Relay hides the old plan and disables acceptance. Only the author can withdraw that proposal, and only while the original matching comment is still the latest visible one. If Jira changes during confirmation, check the handoff again before retrying.

After withdrawal, reopen the meeting and the issue panel. Both should report that the proposer withdrew the handoff. Verify the original comment is still present exactly once.

## Cross-check in Rovo

Select **VIVIC Relay** in Rovo. Ask “Who accepted the latest VIVIC Relay handoff on PROJ-142, and what is blocking it?” Substitute your actual key. Compare its answer with **Check latest handoff** on the same issue.

- Before a proposal exists, expect no verified acceptance. The agent may still show the current assignee and visible blockers.
- After the assigned teammate accepts, compare the proposal, Jira comment ID and acceptance timestamp. Ask again without naming the issue.
- After a change, the agent should request a fresh review or report an unverified handoff. It must not repeat the previous proposal as current. Even an automated edit that advances Jira's update timestamp can require a fresh review.
- The agent may describe how to accept work. Only the designated teammate can accept in the meeting window or issue panel. Release approval remains a separate decision.

## Issue panel and transcript import

For the **project meeting window**, choose a work item in an empty session. Expand **Import a VIVIC meeting** and pick a single-session JSONL file or paste its contents and choose **Import pasted turns**. Download [the five-turn sample](https://raw.githubusercontent.com/Bruce-Yii/vivic-relay/main/demo/release-decision.jsonl) as `release-decision.jsonl` or use the file in the public repository’s demo folder. The importer accepts up to 12,000 characters and 200 completed turns. It ignores assistant output and leaves past questions and playback commands inactive. If the local worker marks a short overlapping reply with `playback: "stop"`, the transcript remains visible as a playback control. A release correction still needs review. Conflicting copies of the same turn must be resolved before import. A correction retires earlier proposals. Choose **Check this turn** on turn 2. The preview should include Android at 5%, iOS on hold and the 1% error stop condition. The earlier 25% plan should be superseded. No comment is sent by importing or reviewing.

Ask **Hey Relay, what is blocking us?** and then **Who owns it?** within 30 seconds. The second question uses the same issue. The reply uses the current Jira user's visible links and assignment. Acknowledgments keep the context. A new statement or an unrelated question ends it. To ask after a missed wake word use the question buttons under **Jira evidence**. Do not read restricted details aloud to a mixed audience.

For the **issue panel**, use the following pasted excerpt.

1. Open the Context Card panel on a test issue in the installed site. Choose **Review a meeting decision → Use meeting notes**.
2. Paste the following four lines as one excerpt. Replace the platform or percentages to try another plan.

```text
Maya: Release Android and iOS to 25%.
Leo: Wait, only Android at 5%.
Sam: Sounds good!
Who will monitor the release?
```

3. Select **Find possible decisions**. Expect two candidates, with Leo's correction first. The positive acknowledgment and question should be excluded. Choose the correction. Check the text before proceeding. A proposal may contain confidential material or a speaker label. Edit it for the intended readers.
4. Choose **Check Jira and preview**. Verify the current assignee and visible blockers. These are observations, not authorization. Change the proposal while a check is running. The old preview must disappear. Run the check again.
5. To test stale data, change the issue in another session before confirming the proposal. Expect a new review request if the Jira version changed. Only submit a test comment on an authorized test issue. Check the returned comment ID and compare the body with the preview. No assignment or deployment should occur.
6. If no one has discussed a highest-priority issue with no acceptance criteria, a generated proposal alone should not remove the missing-discussion hint. Refresh and check the result.

## VIVIC input

Each line may instead contain a complete VIVIC wire event, or a log record from one session. Use one format per excerpt. Only final user turns become candidates. An example wire event is shown below.

```json
{"action":"input.transcript.done","data":{"turn":"u1","text":"Wait, Android only at 5%."}}
```

The panel processes pasted excerpts up to 12,000 characters and 200 final turns. Candidate matching is heuristic. Confirm the wording yourself. It does not listen to the microphone or infer speaker identity. The local integration probe in the repository uses the upstream RealtimeSession with a simulated recognizer and model. It does not exercise live audio, production credentials or Jira writes.
