# VIVIC Relay for Jira

A release lead says “Both platforms at 25%.” Someone interrupts with “Wait, Android only at 5%.” Which plan will the engineer actually receive?

Relay retires the old preview, shows the current Jira assignee and visible blockers, and asks a human to confirm the comment. The assigned teammate can acknowledge that specific version. A later correction or changed evidence calls for review. Nothing here deploys software or changes the assignee.

[项目进度表 · 2026-12-19](ROADMAP.md) · [Jira installation guide](src/forge-app/INSTALL.md) · [Jira walkthrough](src/forge-app/RELAY-TEST.md) · [Dependencies](THIRD_PARTY.md)

## Review Relay

* **Installing on Jira Cloud?** The competition entry is still a draft. Installation requires a site admin and the private distribution link. Look for **Context Card for Jira**. [Review permissions and first steps](src/forge-app/INSTALL.md). No Forge CLI is required.
* **No work item yet?** In the project page, choose **Preview without a work item** and then **Interrupt with a correction**. The sample stays local until you select an issue for a read-only Jira check.
* **Already installed?** Open **VIVIC Relay** in the project or **More actions → VIVIC Relay meeting** on a work item. If the file picker is unavailable, copy the [five sample lines](https://raw.githubusercontent.com/Bruce-Yii/vivic-relay/main/demo/release-decision.jsonl) into **Import a VIVIC meeting → Or paste JSONL**, then choose **Import pasted turns**. [Check the correction and read back a handoff on your own](src/forge-app/RELAY-TEST.md#one-person-verification).
* **No Jira access?** [Download the offline review ZIP](https://github.com/Bruce-Yii/vivic-relay/raw/refs/heads/main/demo/Relay-review.zip), extract it and open **START-HERE.html**. It includes a sample meeting and a simulated handoff.

[Follow the two-minute Jira walkthrough](docs/RELAY-DEMO.md) · [Check a proposal on your own](src/forge-app/RELAY-TEST.md#one-person-verification)

## Try the meeting without Jira

[Watch the 62-second simulation (first cut)](https://github.com/Bruce-Yii/vivic-relay/raw/refs/heads/main/demo/Relay-demo-v1.mp4) · [English subtitles](demo/Relay-en.srt)

This first cut uses the local UI, sample issues and synthesized voices. The handoff example is a separate simulation. The Jira installation walkthrough above covers live issue checks.

[Download the offline meeting](https://github.com/Bruce-Yii/vivic-relay/raw/refs/heads/main/demo/VIVIC-Relay.html) and open the saved HTML file in a browser. Choose **Try read-only example** → **Interrupt with a correction**. Check that Android at 5% replaces both platforms at 25%. The file uses sample issues, blocks network requests and needs no microphone or account.

To build from source, use Node 24 and npm. From the repository root run

```sh
cd src/forge-app
npm ci
npm run verify
cd ../..
node --test scripts/vivic-desk.test.mjs scripts/vivic-floor.test.mjs scripts/release-sample.test.mjs
python scripts/test_check_overlap_stream.py
python scripts/test_short_turn.py
python scripts/test_score_handoff.py
node src/forge-app/scripts/build-meeting.mjs --demo
python -m http.server 8080 --bind 127.0.0.1 --directory outputs/relay-room
```

Open [the local room](http://127.0.0.1:8080/). Choose **Try read-only example**, then **Interrupt with a correction**. Compare the two plans under **What changed**. The preview should keep only the Android 5% proposal. The local room uses simulated data. It cannot prove Jira writes, identity or permissions. No microphone is required.

## Developers only — deploy your own copy

Use your own disposable Jira project and a signed-in Forge CLI. In `src/forge-app`, run `forge register` to create your own copy and replace the placeholder app ID. Run `forge deploy -e development` and `forge install -e development`. Choose Jira and your test site. Keep the generated manifest ID local.

Open **VIVIC Relay** in the project or **VIVIC Relay meeting** on an issue. Start with a test issue with a visible blocking link. Follow the [one-person walkthrough](src/forge-app/RELAY-TEST.md#one-person-verification) to check the final proposal and its receipt. A second account is needed only for acceptance. Treat missing visible evidence as unknown. Only confirm writes to test issues.

## Release status · 2026-12-19

Codegeist 2026, Apps for Software Teams. Production 2.42.0 checks a typed key before switching meetings and reads back a newly posted handoff automatically when the proposal is still current and no question is pending. A recipient can check Jira blockers and ownership without losing the handoff. Open the work item, a visible blocker or the original proposal comment in a separate Jira tab directly from the meeting. Relay rechecks the Jira issue and latest comment after reading the handoff records. The author must still have access to the exact comment to withdraw it or verify a retry. If the assignee changes, review the updated issue and post a new proposal. The project page can look up a newly created item before opening it. Relay rechecks the Jira issue before posting and verifies the latest comment and assignment before recording a handoff. Mid-request changes to permissions, assignment and blockers have been tested with simulated accounts. The project page lets reviewers open an issue by key even when the recent list is empty. A test proposal posted through the meeting window on 2.15.0 was verified in Jira and read back again on 2.16.0 and 2.17.0. Both meeting entry points on the demo site passed the read-only correction check on 2.18.0. On 2.19.0 we cancelled withdrawal in the issue panel and verified the same proposal in the meeting. On 2.20.0 the author withdrew an outdated proposal. Both the meeting and the issue panel reported the withdrawal, and Jira retained exactly one corrected comment. On 2.21.0 a known denial of comment permission no longer holds up another author. This path has been tested with simulated accounts only. On 2.22.0 the demo site retained the old withdrawal and a separate unassigned receipt. Edit-and-restore and withdrawal retry checks used simulated accounts. Independent installation and two-account acceptance still need live verification. [Voice mode](docs/RELAY-SPEECH-TEST.md) is experimental and needs separate local setup. No hosted installation, credentials, meeting recordings or private site configuration are included.
