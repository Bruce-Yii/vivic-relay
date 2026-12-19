# Optional local speaker desk

Experimental Windows setup. Start with the [text workflow](../README.md) to isolate installation and authorization from audio setup. You can check local speech without Jira. Pairing requires a separate Forge installation. The local check has passed in an isolated directory with a fresh Vivic Live checkout, an existing Python environment and locally copied model files. Full pairing on a clean machine remains unverified.

1. From the repository root, run `./scripts/start-vivic.ps1 -Mode InstallBase` with Git, Node 24 and npm. This installs [Vivic Live at ae2f295f2](https://github.com/ECdison6227/vivic-live/commit/ae2f295f2839de48c97b878e172ff9683eecc11a) under `work/vivic-live/ae2f295f2`. Earlier installations are kept separately.
2. In a Python virtual environment install `sherpa-onnx==1.13.6 websockets==13.1 faster-whisper==1.2.1 numpy scipy onnxruntime soundfile`. Extract the [streaming Paraformer model](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-paraformer-bilingual-zh-en.tar.bz2) under `work/sherpa-onnx-streaming-paraformer-bilingual-zh-en`. Include encoder.int8.onnx, decoder.int8.onnx and tokens.txt. Cache [base.en](https://huggingface.co/Systran/faster-whisper-base.en) with `hf download Systran/faster-whisper-base.en --cache-dir work/relay-hf`.
3. Run `./scripts/start-vivic.ps1 -Mode CheckDesk`. Expect “Desk dependencies loaded”. The check loads the local recognizers without opening the microphone, playing audio, generating a pairing code or contacting Jira. An absent tiny.en is allowed. The optional short-turn model is described below.
4. Generate a Forge web trigger URL for `relay-voice` on your development installation and save the URL alone in `work/vivic-url.txt`. Never commit it.
5. From the root run `./scripts/start-vivic.ps1 -Mode Desk`. Follow the [pairing guide](../src/forge-app/RELAY-TEST.md). Start with a synthetic test file. The example files referenced in historical test notes are private fixtures and are omitted. Obtain consent from everyone before enabling a microphone. End the local session and disconnect in Jira.

To stop only the current spoken summary, click **Stop reply** or press **Esc** while the desk has focus. The desk discards the remaining audio, including a paused reply. Local input stays active. This control does not post to Jira or count as a voice detection. **End session** stops the whole desk.

The sender is limited to commands. Keep comment confirmation and handoff acceptance inside the signed-in Jira session.

## Check playback controls locally

Run `node scripts/check-desk-controls.mjs` from the root on Windows with Microsoft David Desktop installed. This uses synthetic speech, the local recognizer and the pinned Vivic session. It runs the production desk script with a virtual Web Audio clock and a simulated Forge connection. The normal run must play a blocker summary, pause it, resume from the saved position, retire it on the next question, play the owner summary, then pause and cancel it. Cancelling the owner question before its answer fails this run. The separate early-Stop cases below require cancellation. The sequence asks about blockers, pauses playback, acknowledges, resumes, asks about ownership and stops. A stop that arrives before the owner question finishes recognition must suppress the late answer. Run `node --test scripts/vivic-desk.test.mjs scripts/vivic-floor.test.mjs` for playback state and echo checks.

To check a Stop that arrives before the earlier question finishes decoding, run `node scripts/check-desk-controls.mjs 540` and then `node scripts/check-desk-controls.mjs 580`. Each command uses the first question and the final Stop from the same David fixture, separated by the indicated milliseconds of silence. Run them one at a time because they generate the same WAV file. A pass requires a cancelled question in the transcript, one Stop command, zero Jira reads and zero clip requests. The Jira transport and desk output are simulated. This checks command ordering, not speaker latency.

Say “Pause playback” to hold a summary and “Resume” to continue. An explicit pause shows a Resume prompt. A temporary hold means the desk is still listening. If another voice starts before the desk processes “Resume”, the earlier command cannot lift an explicit pause. A later acknowledgment also leaves it paused. Say “Resume” again after the interruption. After 3.4 seconds of quiet without a decision the desk drops the held reply. A paused clip expires after nine seconds from receipt, even with the microphone muted. Ask the question again for a fresh answer. “Stop” discards the clip. None of these commands authorizes a write.

If noise interrupts a reply, say “Resume” during the temporary hold to hear the rest or “Stop” to discard it. A spoken restart needs a fresh command covering the latest speech followed by at least 120 ms of quiet. An earlier command cannot release a later interruption. **Continue reply** appears after 800 ms of quiet. Click it or press **Shift + Enter** while the meeting desk has focus to hear the remaining audio once. Press **Esc** to discard the answer instead. New speech hides the button. Muting, an explicit pause, cancellation and expiry prevent manual playback. The local log reports this action as `audio manual-resume`, separately from automatic recovery.

On Windows with the local speech models installed, run `node scripts/check-desk-controls.mjs --recover`. A short tone interrupts the reply to a synthesized blocker question. The test requires the recognized “Resume” to restart the clip at a nonzero offset and the next “Stop” to cancel it. Only the blocker query and Stop reach the mock Jira link. Playback is virtual.

## Reproduce the overlap benchmark

Put the TensorFlow Mini Speech Commands archive at `work/mini_speech_commands.zip`. Keep the archive intact. Use the same Python environment for the driver and for the Python subprocesses started by Node. From the repository root run

```sh
python scripts/check-stop-holdout.py --extra --full
python scripts/check-stop-holdout.py --extra --stream
```

Both commands select the same additional speakers, disjoint from the original regression group. The first checks complete clips. The second feeds 20 ms chunks in real time, with 15 mixed “yes” and “stop” turns followed by the 15 corresponding “yes” clips alone. Each turn lasts three seconds. The stop sample starts at 400 ms and the other speaker starts 50–250 ms earlier. The script reports missed pairs, false triggers, duplicate events and the first detector event relative to the stop sample. Indices start at zero. This measures the input stream position when the event arrives. It does not measure speaker silence or room echo. No Jira connection, microphone or audio output is required for this benchmark.

To isolate a miss, run `python scripts/check-stop-holdout.py --extra --stream --audit-pairs` and repeat with `--reserved`. The audit runs the keyword detector separately on each Stop, mixture and matching Yes. It fails on missing, repeated, premature or false detections. The original mixtures in both groups had zero clipped samples. The ratio is total recording energy, including background sound.

The additional cohort missed indices 10 and 11 in the mixture. Index 10 triggered at 560 ms in isolation. Index 11 also failed in isolation. The reserved cohort missed index 3 in isolation and in the mixture, even though the full stream recovered that pair. These are zero-based indices. Both groups remain in the benchmark.

### Playback after a missed Stop

Run the commands below after generating the local question fixture with `node scripts/check-desk-controls.mjs`. Each pair uses the same Yes recording with the same lead in both trials. These checks drive the local speech recognizer and browser desk logic with virtual Web Audio and a simulated Jira response.

```sh
python scripts/check-stop-holdout.py --extra --stream --aligned --desk-stream --strict
python scripts/check-stop-holdout.py --reserved --stream --aligned --desk-stream --strict
```

The harness compares virtual source starts and stops with the desk's playback reports, including actions after the final input frame. A second start at zero offset still counts as a restart. A held clip without a confirmed Stop fails the cancellation check. A pause before Stop onset cannot establish Stop latency. No microphone or physical speaker is used.

The continuous run exposed a failure that the short replay missed. At index 11 the first speaker triggered a local hold before Stop. A final acknowledgment restarted playback 2,121 ms after Stop onset. Replaying the same audio and final event reproduced that restart. A transcript alone now cannot release the interrupted clip when its coverage extends more than one second past the local hold. This is measured on the input clock, so slow decoding of a short acknowledgment still permits playback. A long genuine acknowledgment may require an explicit “Resume”. The independent quiet-ack detector retains its acoustic checks. Replaying the failing event now leaves the clip held. This does not confirm a Stop.

| Matched desk replay | Confirmed stops | Still held | Restarted during Stop | Yes recovered | Median / P95 cancellation |
| --- | ---: | ---: | ---: | ---: | ---: |
| Additional | 13/15 | 2 | 0 | 15/15 | 428.4 / 797.1 ms |
| Reserved | 6/6 | 0 | 0 | 6/6 | 520.7 / 661.5 ms |

Both strict checks failed. Indices 10 and 11 still lack Stop confirmation. The reserved median exceeded 500 ms. Cancellation timing includes successful trials only. In 15 of the 21 mixtures the virtual pause preceded Stop. These two full runs overlapped in time and used the one-second limit on both final and provisional acknowledgments. No provisional request reached the limit. The final code exempts independently checked quiet acknowledgments to preserve slower single voices. A focused rerun kept both misses paused, recovered both paired Yes controls and passed one additional external pair. These are repeated recordings, not additional participants.

For an onset-matched stream, use `python scripts/check-stop-holdout.py --combined --aligned --trace`. The original command starts isolated Yes at 400 ms. This variant advances each control by the same 50–250 ms used in its mixture, verifies PCM equality up to the first added Stop sample and rejects clipping. It preserves the mixed input. Both runs reuse the same speakers. The matched replay also delivered 19/21 first events with a 440 ms median and 760 ms P95. The same two mixtures were missed. The 21 Yes controls produced zero false stops, and there were no duplicates or premature hits.

### Does the capture frame change the result?

Run both commands with the same local Speech Commands archive.

```powershell
python scripts/check-stop-holdout.py --extra --stream --phase-sweep
python scripts/check-stop-holdout.py --reserved --stream --phase-sweep
```

These are keyword-only replays. Each pair and its matched Yes control start 0 through 9 ms later in a 10 ms frame. The two voices move together. The clock starts at the shifted Stop clip onset. The script returns failure for any miss, early hit, duplicate or false stop. These are repeated measurements of 21 pairs, not 210 independent speakers.

At 800 ms, if the normal ending check fails, the worker can align to the first active sample inside the initial frame. Both the aligned and original windows must pass the competing-word veto. Compared with commit 176b62e, this recovered one missed event at a 4 ms offset and brought 15 first hits forward by 60–190 ms. No hit moved later. Both commands still fail. Extra pairs 10 and 11 and reserved pair 3 (zero-based) were missed at all offsets. No matched Yes control triggered. The separate 958-mixture competing-word test still produced two false stops. These timings exclude ASR fallback and speaker output.

### Additional speaker checks

For a second cohort, run `python scripts/check-stop-holdout.py --reserved --stream`. This skips both earlier cohorts and uses six additional pairs without repeating a speaker. Use `python scripts/check-stop-negatives.py` for the separate non-command regression. It checks 528 clips across seven labels and six local summary recordings. The 14 optional synthetic meeting phrases require Windows PowerShell and `scripts/synthesize-relay.ps1`. The synthetic phrases are also used in training. These clips measure isolated keyword false alarms, not acoustic echo cancellation. Separately run `python scripts/check-stop-negatives.py --ack-only` to force the secondary overlap detector on 75 standalone Yes clips at 640 ms, 1000 ms and the full padded duration. This bypasses the transcript gate and counts an alarm on any crop once per speaker.

To train the additional early detector, install PyTorch and ONNX, prepare the speech archive and synthetic phrases, and run `python scripts/train-stop.py --causal`. The final weights go to `work/stop-causal-1400.onnx`. The distributed model is `scripts/stop-causal.onnx`. For the additional streaming classifier run `python scripts/train-stop.py --streaming` and compare `work/stop-streaming.onnx` with the shipped `scripts/stop-streaming.onnx`. Both partial-word paths require mixed-speech evidence. Overriding a low meeting-context score requires strong agreement between three models. Existing full-word recognition remains available.

### Acknowledgments during playback

Run `python scripts/train-stop.py --affirmative` with the same local fixtures to train `work/affirmative.onnx`. The shipped model is `scripts/affirmative.onnx`. It classifies an onset-aligned segment as other speech, overlapping Stop and Yes, or isolated Yes. The training split excludes the original validation speakers and the six fixed replay speakers. A single aligned classifier cannot cancel playback by itself.

Train the two equal-level speech models separately with `python scripts/train-stop.py --paired` and `python scripts/train-stop.py --paired-guard`. They use the same speaker exclusions and different seeds. The second model includes competing non-command words mixed with Yes. Training writes `work/paired.onnx` and `work/paired-guard.onnx`. Train the residual network with `python scripts/train-stop.py --residual` to produce `work/early-residual.onnx`. The desk loads reviewed copies from `scripts/`. Neither training nor playback needs a paid service.

* The earliest mixture path evaluates a 480 ms prefix, then rechecks the first 400 ms from the same onset. The residual classifier must exceed 0.98 on both. The paired and affirmative classifiers must exceed 0.80 and 0.90 respectively on the longer prefix and 0.60 each on the shorter one. Run `python scripts/check-stop-negatives.py --early-pairs` for 453 non-command mixtures with rotated partners. They reuse validation speakers. Run `python scripts/check-stop-negatives.py --prefix` for all prefix paths at four offsets.
* A delayed Stop can emerge after a competing voice. At 800 ms the recognizer checks three crops from the same onset. The paired score must exceed 0.70 at 480 ms, the guard score must exceed 0.70 at 800 ms and both residual scores must exceed 0.95. The mixed-word score must rise from at most 0.50 at 480 ms to above 0.50 at both 720 and 800 ms. This vote cannot combine with ordinary adjacent votes. Run `python scripts/check-stop-negatives.py --late-pairs` for the rotated controls.
* The other mixture paths check audio prefixes from 480 to 800 ms at 80 ms intervals. The same evidence must hold for two consecutive prefixes. A change in the voting models cannot confirm a Stop. The original path requires both paired models above 0.90. A second path requires a residual network above 0.98 with at least one paired model above 0.50. A third requires the residual score above 0.80, the paired and affirmative scores above 0.90 and the competing-word model above 0.50. A confident ordinary Stop bypasses the mixture check. When the fallback relies on a partial word, it suppresses the vote if both the paired and competing-word models score the mixture very low.

### Confirming a mixture at 560 ms

A new check requires the word, paired, residual and affirmative models to each assign Stop a probability above 0.90 at both 480 and 560 ms from the same onset. At 560 ms the mixed and streaming models must also each exceed 0.50. The competing-word veto still applies. Repeated votes on the same features reuse the model output for that prefix only.

Run `python scripts/check-new-speakers.py --cross-pairs` to switch off just this confirmation and compare both paths on identical audio. This diagnostic reuses the 24 external Stop speakers and 24 Yes speakers. Each Yes keeps its lead and is paired with every other Stop, excluding its original partner. Across 552 mixtures both paths detected 434. One first event moved from 420 to 360 ms after Stop onset. None moved later, repeated or fired before hearing Stop. The command exits with a failure because 118 mixtures still had no keyword event. These are keyword-only results on repeated voices.

The six-pair reserved set was inspected during development. Treat it as regression evidence. In the keyword stage one of its first events moved from 590 to 510 ms after Stop onset. The original 24 external mixtures, both 25 ms lead adjustments, matched RMS, and 58 isolated Stops showed no changes. The separate interference check still triggered twice in 958 mixtures. The evidence supports a limited timing improvement and no claim of better recall.

The earlier virtual desk baseline on the reserved recordings measured a 506.9 ms median and 644.1 ms P95 cancellation time in a separate run. After the change all three replays of the same six pairs met the virtual timing gate. Each run confirmed all six Stops and recovered all six Yes controls. The runs overlapped other local checks, so differences in wall time also include scheduling. The independent keyword comparison above uses input time.

| Repeated virtual desk run | Median cancellation | P95 cancellation |
| --- | ---: | ---: |
| 1 | 468.8 ms | 642.7 ms |
| 2 | 466.0 ms | 644.5 ms |
| 3 | 466.3 ms | 639.6 ms |

These runs do not measure speaker silence. The two unresolved mixtures in the additional cohort still prevent a full pass.

### Timing the Stop confirmation

Run `python scripts/check-new-speakers.py --compare-confirmation` with both archives installed. The command runs identical PCM twice, first with the three-model agreement check disabled and then with it enabled. The 400 and 800 ms checks remain active in both runs. It reports zero-based pair indices and keyword timestamps relative to the second speaker's onset. The equal-peak and matched-RMS runs reuse speakers. A miss still fails the command even if it occurs in both runs. This measures the local keyword worker. Use the streaming checks below for the first event delivered to the application and the acoustic test for speaker cutoff.

Use `python scripts/check-new-speakers.py --timing-offsets` to shorten or lengthen the first speaker’s lead by 25 ms. The second speaker’s onset stays at 400 ms. Report these trials separately from the fixed benchmark because they reuse its recordings. Shortening the lead improved from 19/24 to 20/24 with the new check. Pair 17 was detected 510 ms after Stop began. Lengthening the lead stayed at 17/24. Neither run passed the recall gate.

From 560 through 800 ms, the residual mixture model, mixed-word model and eight-class word model must each score Stop above 90% at two consecutive checks 80 ms apart for this new path to fire. It also requires support above 50% from at least one of the guard and paired models at each check. A vote for another path cannot complete this pair. On the 15 additional and six reserved pairs, one detection moved from 550 to 390 ms. The other 20 were unchanged, including three misses. Equal-peak and matched-RMS runs both stayed at 21/24. No new duplicates or isolated Yes triggers appeared. Run `python scripts/check-new-speakers.py --competing-word` to isolate this path on 958 interference recordings. It produced zero false stops, including the 103 pairs with both speakers outside Mini Speech Commands.

A real-time replay with `python scripts/check-stop-holdout.py --combined --trace` delivered 13/15 and 6/6 first events. The pooled median was 440 ms and P95 was 760 ms. No isolated Yes triggered Stop. There were no duplicates or premature hits. Two misses still fail the gate.

The previous comparison covered the following two timing checks. At 400 ms from the first voiced frame, the competing-word model must assign Stop more than 90% probability. Each of the paired, residual and affirmative mixture models must also exceed 90% on both the first 320 ms and the first 400 ms. At 800 ms, a late second speaker can qualify if Stop exceeds 90% on both the 720 and 800 ms windows, and the full window also passes the paired and mixed checks above 90% and 80% respectively. Both checks use the same starting frame and only audio already received. A failed check leaves the other detectors running.

In that earlier paired replay, five of the 21 additional trials confirmed 10–220 ms earlier. One of the 24 equal-peak trials confirmed 80 ms earlier. Two matched-RMS trials improved by 10 and 80 ms. No trial lost an existing detection. The keyword worker alone still missed three cases in each of these three groups. The full 958 non-command mixture stress test retained four false stops. Prefix checks alone raised no false stops in 620 controls replayed at four alignments.

The optional training step `python scripts/train-competing.py` reads Mini Speech Commands and excludes every speaker ID found in the external test archive, the original six replay speakers and the reserved hash bucket. It uses a separate validation bucket. The model classifies eight words, including six alternatives to Stop and Yes. It writes `work/competing-words.onnx`. The live detector uses the reviewed file in `scripts/`. This exclusion applies to the new classifier only.

A candidate Stop can be rejected if a specific alternative has probability above 0.80 and the residual Stop score is at most 0.98. This check starts 480 ms after onset. From 560 to 800 ms, the detector also compares the current prefix with the prefix ending 80 ms earlier. Both must give the same alternative more than two thirds of the probability. A residual score above 0.98 together with a streaming Stop score above 0.50 protects a corroborated Stop from this veto. After 800 ms, the same alternative must also hold a majority on the latest 800 ms. At 1600 ms the old window has no overlap and cannot veto anything. The check never generates a new command or authorizes an automatic resume.

For a broader stress test, run `python scripts/check-new-speakers.py --competing-stream`. It takes the first recording per speaker per word in the verified test archive and pairs left, no, up, right, down and go with another speaker saying Yes. The lead ranges from 0 to 250 ms. Speakers can recur and overlap development data. This is a keyword regression, with no ASR, Jira or physical playback. The original detector produced 11 false stops. The first competing-word check reduced that to 7. Applying shared gain to the 24 over-range mixtures left all 7 errors unchanged. With the same gain, checking two aligned prefixes reduced this to 5 of 958. Requiring the same high-confidence alternative across the word ending and a fresh check on delayed retries reduced this to 4 of 958. The next check defers a weak rolling candidate before 400 ms and checks for an alternative word on two right-aligned crops when the left-aligned vote is inconclusive. False stops fell to 2 of 958. One of the 103 mixtures in which neither speaker ID appears in Mini Speech Commands still triggered. The test exits with status 1. Keyword timestamps were unchanged across the additional, reserved, equal-peak, matched-RMS and two shifted-lead groups and 58 isolated Stop recordings. Participants and recordings can recur across experiments. Run `python scripts/check-new-speakers.py --competing-late` to isolate the new 800 ms vote on those same mixtures. It triggered on 0 of 958. The controls were inspected during development and do not estimate field accuracy.

* When the recognizer reports Yes or Yeah, the affirmative and paired models can corroborate a hidden command at 720 and 800 ms with a supporting vote from the competing-word model. Jointly low mixture scores suppress crop-based false alarms. Otherwise two crop classifiers must agree on four matching windows spanning at least two different end times, or the aligned mixture must be corroborated by four positive windows from the second crop classifier.
* Run `python scripts/test_stop_score.py` for timing and voting checks. Use `python scripts/check-stop-negatives.py --competing` to mix Yes with six other non-command labels at equal peaks in 72 trials. This test exercises the keyword worker only. It repeats recordings and can include the same voice in both channels. The separate `--ack-only` test forces the recognizer's Yes path. Report both failures independently. Use `python scripts/check-stop-negatives.py --prefix` to isolate prefix voting across the 620 controls at offsets of 0, 40, 80 and 120 samples. It disables the rolling keyword score for attribution and leaves onset detection active.

A quiet Yes can release a temporary hold while final transcription continues. The desk checks that the reply is current, the microphone has stayed quiet and no explicit pause or cancellation took precedence. This signal cannot change a proposal, accept responsibility or call Jira. The desk replay reports the pause and resume separately.

### Independent voices and desk playback

Save the unmodified [Speech Commands v0.02 test archive](https://storage.googleapis.com/download.tensorflow.org/data/speech_commands_test_set_v0.02.tar.gz) by Pete Warden and contributors ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) as `work/speech_commands_test_set_v0.02.tar.gz`. With Python 3.11 or newer run `python scripts/check-new-speakers.py --trace --strict`. The script checks the archive digest, excludes all Mini Speech Commands speaker IDs and matching decoded waveforms, then selects 48 distinct speakers. Each of 24 equal-peak mixtures starts Yes 50–250 ms before Stop. The same 24 affirmations play again in isolation. If the sum exceeds full scale, the default replay scales both the mixture and its matching Yes control by the same factor to bring the mixture peak to 0.98. Other pairs are unchanged. To reproduce the earlier 48-turn desk benchmark use `python scripts/check-new-speakers.py --desk-stream --legacy-clipping --strict`. That input clipped three samples in zero-based pair 10. After the correction, both turns in that pair passed a separate desk check. The larger competing-word and retake diagnostics retain their original PCM conversion for comparison. The strict switch fails on a miss, duplicate, premature event, false stop, median above 500 ms or nearest-rank P95 above 900 ms. Run `python scripts/check-stop-holdout.py --combined --trace` for the pooled 15 + 6 gate. It runs the cohorts in separate processes and returns a nonzero status if the combined gate fails.

Run `python scripts/check-new-speakers.py --negatives` for a small independent check. It excludes the 48 speakers from the external replay before selecting six new Yes speakers and six other speakers saying Left, No, Up, Right, Down and Go. It checks the keyword worker on the six equal-peak mixtures and forces affirmative review of the six Yes recordings alone. This offline check does not measure speaker output or microphone echo.

For a desk check on Windows, run `node scripts/check-desk-controls.mjs` to generate the spoken question and then `python scripts/check-stop-holdout.py --reserved --stream --desk-stream`. Use Node 24. The desk JavaScript runs in a VM with virtual Web Audio, a simulated socket and a fixed Jira response. Vivic and the local recognizers process real-time frames. Check for exactly one cancellation and one Stop after each mixed onset. Stop starts at 400 ms. For an isolated Yes, the clock starts at the first nonzero PCM sample. The external controls retain their original 50–250 ms lead. The report includes this onset as offsetMs. A negative pause time can reflect the earlier Yes. Only the current reply contributes to pauseMs, cancelMs and stopMs. Timing comparisons precede rounding. All trials end at the same deadline relative to their start, including the last. Playback and stop actions during decoder drain fail the last trial and cannot rescue a missed cancellation. Count temporary pauses on affirmations separately from discarded replies. The virtual source does not end on its own. This probe cannot measure physical speaker silence or microphone echo.

### Operator recovery replay

Run `python scripts/check-new-speakers.py --manual-recovery` after generating the spoken question with `node scripts/check-desk-controls.mjs`. This separate diagnostic uses the same local speech engines and a virtual audio sink with a simulated Jira response. It exercises four previously failed inputs, in order: Stop mixtures 1, 2 and 5, followed by isolated Yes control 5. The test sends Esc for each Stop and Shift + Enter for Yes 200 ms after the button becomes available. The operator intent is supplied by the test. Never count this result as voice recognition or as a human usability trial.

A short one-word statement with an ASR span of at most 600 ms can leave an existing hold available for review. That fragment does not start playback. After manual continuation, a delayed ordinary statement covered by that decision must not cancel the answer again. The transcript stays visible. Explicit playback commands, questions and release corrections retain their usual handling. Listen for the correct suffix and check that dismissing the answer does not restart it.

On December 19 three consecutive runs each discarded all three held Stop answers and continued the isolated control once. The separate 48-case run without keys still failed. It cancelled 21/24 (median 427.0 ms, P95 604.2 ms) and resumed 23/24 (median 1087 ms, P95 1929 ms). The second mixture first held at 701 ms. In a separate Edge check using simulated audio, Shift + Enter continued from the held offset and Esc discarded the answer.

### Quiet speech and background controls

Use Node 24 with the same two archives. These commands only exercise the browser's temporary playback hold in virtual Web Audio. They do not start recognition, open a microphone or contact Jira.

```sh
python scripts/check-new-speakers.py --gain-sweep --trace
python scripts/check-new-speakers.py --gain-sweep --equal-rms
python scripts/check-new-speakers.py --backgrounds --trace
python scripts/check-new-speakers.py --backgrounds --with-speech --trace
```

The gain sweep replays each of the same 24 mixtures at 1, 1/2, 1/4 and 1/8 amplitude. Each run starts with a fresh desk. The first hold is timed at the end of the triggering 20 ms frame. The Yes recording starts 50–250 ms before Stop. A frame ending at or before the 400 ms Stop boundary contains only the partner (`beforeStop`). `by500` counts holds strictly after that boundary and within 500 ms of it. `late` counts slower holds and `missing` means no hold during the three-second clip. Neither early nor later holds prove recognition of a word. The full replay below uses wall time and reports cancellation separately.

The background check plays the test archive's 408 one-second `_silence_` recordings once at their original level and once at a target of 700 RMS in signed 16-bit samples, limiting gain to avoid clipping. The two passes reuse recordings. Any pause here is unwanted. This is separate from the synthesized playback echo paths.

#### Local hold replay on December 19

The new path needs five consecutive foreground frames, periodicity on at least two, changing level and spectrum, and rising energy in sample differences. An earlier version without the rise check increased unwanted holds from 80 to 159 at 700 RMS and was discarded. These clips are now development data. The table compares the same PCM against commit `9419a63`. Each row totals 24. The half and quarter gains apply to both speakers together.

| Mix and amplitude | Held before Stop | Within next 500 ms | Later | Never held |
| --- | ---: | ---: | ---: | ---: |
| Equal peak, original, both builds | 14 | 9 | 1 | 0 |
| Equal peak, half, both builds | 10 | 12 | 2 | 0 |
| Equal peak, quarter, previous | 0 | 8 | 0 | 16 |
| Equal peak, quarter, revised | 6 | 11 | 1 | 6 |
| Equal peak, eighth, previous | 0 | 0 | 0 | 24 |
| Equal peak, eighth, revised | 2 | 3 | 0 | 19 |
| Equal RMS, quarter, previous | 0 | 3 | 0 | 21 |
| Equal RMS, quarter, revised | 4 | 5 | 1 | 14 |

Before the background filter, holds affected 185/408 original clips and 80/408 at the 700 RMS target. The affected clips and first hold times matched the previous build on both passes. The test does not measure a false semantic Stop or permanent cancellation. The late second pair at original amplitude is also unresolved.

The real-time replay before background filtering at original amplitude passed 21/24 cancellations and 23/24 acknowledgment recoveries. Its strict verdict was **fail**. Of 24 mixtures, 14 paused before Stop, nine within the following 500 ms, and one at 704 ms. Mixtures 1, 2 and 5 remained held without cancellation or restart. Control 5 stayed held. Successful cancellations had a median of 427.4 ms and P95 of 599.9 ms. This is a virtual sink with a simulated Jira response.

#### Background filter and mixed speech

A steady, broadband sound can pass the same two-frame test as a consonant. The desk now compares changes in consecutive samples over up to five frames and checks for periodic speech and an increase above recent background energy. Only the local hold decision changes. The original samples still reach recognition.

In the `--with-speech` variant each one-second noise recording plays twice to leave room for the full word. The test subtracts the exact Yes control from the equal-peak mixture and inserts the remaining Stop at its original 400 ms onset. It cycles 24 recordings 17 times each in archive order. Noise targets 700 RMS. If necessary the whole mix is attenuated to prevent clipping. A first hold after the background repeats at one second can also reflect the loop boundary. These are 408 constructed mixtures with reused speakers, not 408 live participants. All clips are development data.

| Temporary holds on identical input | Before filter (678f657) | With filter |
| --- | ---: | ---: |
| Noise only, original level | 185 | 80 |
| Noise only, target 700 RMS | 80 | 64 |
| Mixed, before Stop or at its boundary | 29 | 24 |
| Mixed, next 500 ms | 354 | 358 |
| Mixed, later | 22 | 23 |
| Mixed, no hold | 3 | 3 |

Each row for noise alone covers 408 clips. The final four rows partition the mixed run. Clip 125 (one-based) slowed from 500 to 520 ms. The same three mixtures never paused. With no added noise all 192 first-hold results across the two gain sweeps matched the previous build. The remaining false holds and delayed responses prevent a claim of reliable operation in a noisy room.

The same 48 real-time trials after filtering again failed the strict gate with the same failed cases. First holds split 14 before Stop, nine within 500 ms and one at 695 ms. Among 21 cancellations the median was 433.7 ms and P95 was 615.5 ms. Among 23 actual resumptions the median was 1056 ms and P95 was 1976 ms. These results do not show faster confirmation.

### Recording and stream checks

Run `python scripts/check-new-speakers.py --audit` to check the recording boundaries without running recognition. The audit prints zero-based pair indices whose final 10 ms RMS is at least 20% of the recording peak, ignoring exact trailing zero padding. This is a listening cue, not a diagnosis of why a command failed. Every original case and timing reference stays in the test. A noisy lead or clipped ending can make the inserted clip boundary different from the audible start of a word.

To compare levels on the same 24 pairs, run `python scripts/check-new-speakers.py --equal-rms --strict`. Each word has the same energy over one second from its trimmed onset, including zero padding. A common gain keeps the sum below full scale. The control keeps the same Yes waveform as its mixture. The default run still matches peaks. Neither condition measures perceived loudness or room acoustics. Report these runs separately. Add `--desk-stream` to include virtual playback.

For the external set run `python scripts/check-new-speakers.py --desk-stream --strict`. For the reserved set use `python scripts/check-stop-holdout.py --reserved --stream --desk-stream --strict`. The virtual desk always rejects playback failures. Strict mode also rejects a median cancellation above 500 ms or nearest-rank P95 above 900 ms. The summary uses unrounded timestamps from successful cancellations only. Per-case logs round milliseconds for display. This repeats the question before all 24 mixtures and 24 isolated affirmations. Read the per-case `reasons` even when the gate exits with an error. A temporary pause followed by a resume is a failure for a Stop mixture. For an isolated affirmation, `resumeMs` measures from speech onset to the first resume of the current summary. An uninterrupted reply has no resume delay to report. The event list distinguishes a resume request from actual virtual playback. The number in a `final-through-` or `soft-through-` event is the absolute input position in milliseconds covered by that request. Other event times are relative to the inserted word. A delayed acknowledgment or question must not release a hold on a newer speaker. For a final acknowledgment, the desk can recognize a return to a low background level learned before the first strong syllable. It compares energy and the rate of sample changes, requires 120 ms of matching background before the transcript boundary and at least 120 ms of silence before resuming. This check never authorizes provisional playback, changes the transcript or identifies a person.

An early acknowledgment can release a temporary hold after 640–800 ms if the recognizer heard Yes or Yeah and the last six frames were quiet. All four acoustic classifiers must favor a solo voice and at least two must give it 80% confidence. This decision cannot override a manual pause, restore a discarded summary or change the transcript. Run `python scripts/check-new-speakers.py --ack-release` to force the affirmative condition across four alignments of the 45 mixed and 45 isolated recordings. This probes the new decision in isolation. A later transcript decision can still be wrong.

### When a Yes may cover another voice

The desktop keyword worker checks a 480 ms and a 560 ms prefix from the same onset for signs of overlapping speech. In the original check both windows must score above 0.60 on the residual model, with at least one supporting vote above 0.60 from the paired or guard model, to flag possible overlap. This lower confidence signal can only withhold a provisional or final acknowledgment resume for that short turn. It cannot issue Stop, post to Jira, change the words or supersede an explicit playback command. The desk may keep a reply paused until it expires. Check the transcript and ask again if needed.

An additional check looks for a sudden level drop during a loud syllable followed by sustained sound. It compares adjacent 20 ms windows within the first 560 ms. The first must be within 6 dB of the loudest window and the level must drop by more than 20 dB. All four following frames must stay within about 24 dB of the peak and above a noise floor of 0.0025 RMS. The paired model must also score the mixture above one third on both prefixes. This check only inhibits automatic resume. A held response still counts as a missed cancellation.

Run `python scripts/check-new-speakers.py --desk-timing` after generating the local spoken question. This diagnostic uses pairs 0, 1, 4, 16 and 17 from the external set, first with a 25 ms shorter lead and then with a 25 ms longer lead. Ten corresponding Yes clips follow in the same order. These deliberately challenging cases reuse speakers. Count unsafe restarts separately from missed cancellations and failed acknowledgments. The desktop test runs at real-time speed with local recognition, simulated Jira and virtual playback. The first run restarted one answer after Stop. The previous guard update restarted none, but only two Stop trials passed. Six remained on hold and two lacked a Stop command. Eight of ten acknowledgment controls passed. The latest three-model check raised full cancellations to 3/10 in two runs. With the bounded final trial, cancellation times for these three were 442, 499 and 1,335 ms. Six remained paused and one cancelled locally without a Stop command. Zero restarted, and 8/10 controls passed. These ten trials reuse five pairs. With only three hits the nearest-rank P95 is the maximum. The harness verifies that each mixed PCM first differs from its matching control at sample 6,400. An event ending at this boundary contains no Stop samples. This test still exits with a failure.

A quiet onset can move the detector's start by more than 200 ms. Before withholding a transcript-based resume on the original check, the worker looks back up to 240 ms for sustained, rising low-level speech. It rechecks both prefixes from that earlier onset. It defers to the ordinary transcript decision only if the residual and paired models both reject the overlap on both earlier prefixes. This cannot release a hold caused by the level drop or override Stop.

Run `python scripts/check-new-speakers.py --desk-weak-ack` for the specific soft-onset regression. The same validation Yes is replayed at quarter, half and original amplitude. Each trial also has a matching Stop mixture. The three acknowledgments improved from one successful release to three. All three Stop trials cancelled but the median cancellation time of about 780 ms exceeded the 500 ms target. This diagnostic uses a known failure and cannot establish new-speaker performance.

Run `python scripts/check-new-speakers.py --guard-mixtures` to check whether any previously protected mixture loses its initial hold. This isolates the 560 ms decision across five gains, four frame alignments and four renderings of the 24 external pairs. No previous hold was lost in 1,920 trials. The count rose from 1,291 to 1,311. These counts include cases where an actual Stop takes precedence in a live session. They measure neither cancellations nor end-to-end playback safety.

Run `python scripts/check-new-speakers.py --guard-levels` to repeat the isolated Yes test at gains 0.25, 0.5, 1, 1.5 and 2, clipping to PCM range. Any flagged case still fails. Replaying a flagged input without the level check identifies newly introduced vetoes. Across 108 speakers and four alignments at each gain, false holds fell from 8 to 0 in 2,160 trials. The eight failures came from one recording at two gains.

Run `python scripts/check-new-speakers.py --guard-resume` with both archives above. The command isolates this check from Stop detection by disabling the command classifiers. It tests four input alignments per recorded Yes and reports validation speakers separately from the remaining external speakers. It does not measure end-to-end recovery.

The desktop replay prints the Stop trial indices before the strict verdict. `resumed` includes a restart even if a later event cancels playback. `held` means the trial ended paused without a restart. Both fail the Stop test. `other` lists the remaining failed trials. These are virtual playback events, not acoustic endpoints.

### Decoder load

On multi-threaded runs, a short utterance can start decoding after 240 ms of silence. The original 450 ms detector still decides when to publish. Relay reuses work only when the final audio matches the preview byte for byte. Extra speech, a changed boundary or a failed preview forces a full decode. The preview cannot publish text or trigger a command. Set `RELAY_ASR_PROFILE=1` to log decoder time, remaining wait and reuse without logging speech.

The virtual desk records the audio position covered by the request that actually restarted playback. A late request ignored by the desk has no effect on the next trial. Resumes without valid in-turn timing and duplicate restarts fail the replay.

For faster short-turn checks, you can also cache the optional [tiny.en model](https://huggingface.co/Systran/faster-whisper-tiny.en) with `hf download Systran/faster-whisper-tiny.en --cache-dir work/relay-hf` before starting the desk. The tested tiny.en snapshot was `0d3d19a32d3338f10357c0889762bd8d64bbdeba`. Keep base.en installed. With one ASR thread Relay attempts the smaller decoder for segments up to two seconds. Only short playback controls, simple acknowledgments and follow-up questions can take this path. Other candidates are decoded again from the original audio with base.en. Missing local weights leave base.en in use. The live recognizer never downloads a model.

With multiple ASR threads the optional tiny.en model checks a suspected mixture in parallel after 480 ms of speech. Its only usable output is an English Yes or Yeah hint. For an interruption the 640 ms acoustic check must be undecided, followed by corroboration at 800 ms. A late result uses the same fixed audio prefix and expires after 1100 ms. The hint cannot replace the transcript, resume playback or post to Jira. Set `RELAY_SHORT_ASR=0` before starting to disable the optional model.

Run `python scripts/check-stop-negatives.py --late-probe` to force a positive English hint on 620 non-command cases at four frame alignments. This isolates the new path. It cannot certify the separate keyword worker or final transcript review.

Set `RELAY_SHORT_ASR=0` to compare with base.en alone. Set `RELAY_ASR_PROFILE=1` to report per-turn voice activity detection, decoding and overlap check times on standard error. These profile lines contain timings and sequence numbers only.

The local decoder uses up to three threads. With only two logical processors available it uses one thread, greedy decoding and no speculative second pass. The Windows sender requests above-normal priority only for the speech child when more than one decoder thread is available. On a busy CPU the upstream short-word filter can discard delayed acknowledgments. Relay retains a local final only for a short affirmative with sustained speech in its original audio interval, tags it as local ASR, and counts recoveries in the replay report. Finite offline input waits up to 20 seconds for the recognizer to drain. Under simultaneous decoding load, a later stop may supersede resume before transcription completes. The six-turn probe deliberately flags that missed resume. Stop still wins.

The 12-turn fixed replay reports two separate counts. Text controls are recognized from the transcript alone. Playback stops also include an acoustic keyword in the exact time span of a short overlapping affirmative. Relay preserves the original words even when the detector stops playback. This evidence cannot create a Jira proposal or accept one. The timing column measures the input stream, not physical speaker silence.

### Repeat the checks

Run `python scripts/test_check_overlap_stream.py` for offline metric tests. With local speech fixtures installed, run `python scripts/check-stop-holdout.py --extra --stream` and then `python scripts/check-stop-holdout.py --reserved --stream`. Add `--trace` for per-event sample positions. For first hits over 900 ms the report shows the detection path, the sample offset from the start of Stop and the additional input consumed before the event was observed. Recognition and buffering can both contribute to the latter. These values cannot measure physical silence. Count missed pairs separately. P95 uses nearest rank across first hits. A successful replay process only means the measurement finished.

On Windows with the local models, Microsoft David Desktop and Python psutil installed, run `python scripts/check-desk-load.py` separately. It runs three six-turn replays on two logical processors with a competing worker, checks that no reply arrives after Stop and reports the load as a percentage of one processor. The desk transport and Jira replies are simulated. All queued reply callbacks must settle without starting any clip after Stop. Each round requires the full sequence and a competing worker using at least 50% of one logical CPU.

On December 19, the earlier command-only check passed three times, but connecting the virtual playback sink exposed a held first answer. The first Resume started at zero. With the single-thread decoder change, all three full runs passed. The competing worker used 83.1%, 81.1% and 80.8% of one CPU. The first summary resumed at 620, 640 and 700 ms into the clip, respectively. Those are saved positions, **not interruption latencies**. Input scheduling lag P95 was 63, 65 and 75 ms. The sink records source starts and stops without rendering sound or testing physical echo.

On a single ASR thread, Relay tries a 15-second encoder window for speech up to four seconds long. All speech samples remain in the window. For clips up to two seconds, only the compact decoder’s existing control, acknowledgment and question vocabulary is eligible. Longer eligible clips must be questions explicitly addressed to Relay or Vivic. An unsupported encoder or an ambiguous transcript falls back to the regular decoder with the same PCM. Set `RELAY_ASR_PROFILE=1` to inspect decode costs. The first question took 947–962 ms of decoding in these runs, compared with 2549 ms in the earlier instrumented failure. In a separate 16-clip David and Zira replay, both voices retained the original rollout numbers and correction. One Zira wake word still came back as “Really” in the full decoder. The fast path did not treat it as a request.

Read `PCM input lag ms` as the difference between the scheduled and actual delivery time of each 20 ms frame. The report shows the 95th percentile, maximum and last frame. A late sender can make the decoder appear faster by stretching the replay. Inspect this line alongside `keyword`, `final control` and the returned clips. A cancelled owner query means Stop arrived before the answer could be played. Report cancellations separately from completed answers. None of these timestamps measure speaker silence.

## Two commands in quick succession

The local detector normally suppresses duplicate events for 1.1 seconds. A new voiced onset can now end that lock after at least 300 ms of quiet following both the previous detection and the last voiced frame. It keeps the quiet lead-in so a low-energy consonant crossing the frame boundary survives.

Run these from the repository root with the same Mini Speech Commands archive and local speech environment.

- `python scripts/check-overlap-stream.py --rapid` feeds the Node stream at real time. After a 350 ms gap, all nine Stop → Stop pairs produced two acoustic events and all nine Stop → Yes pairs produced just one. The three recordings of each word are reused. This scores event positions, not speaker silence.
- `python scripts/check-stop-negatives.py --after-stop` tests the keyword worker alone. A fixed short Stop precedes each new word by 350 ms. Second Stop detections rose from 36/58 to 53/58 and then 54/58. At 480 ms a short word followed by four quiet 20 ms frames can now be checked by five local classifiers. All five must agree on Stop and the existing competing-word check can still veto it. All 528 non-command follow-ups avoided a second trigger on both versions. The four remaining misses also failed in isolation at the same sample positions. A separate comparison of 81 single Stop recordings from 24 external speakers including retakes stayed at 69/81 with or without the short-word check. All 69 isolated Yes recordings stayed negative. This check exits with an error on any miss or false trigger.

Sequential speech and simultaneous speech are separate tests. The rapid pairs do not count toward the 21 overlapping pairs.

## Desk echo replay

Use Node 24 and FFmpeg on PATH. For the recorded cases, use the Python environment and Mini Speech Commands archive described above. For synthetic cases, generate David and Zira WAVs with scripts/synthesize-relay.ps1 on Windows. Run from the repository root in PowerShell.

```powershell
foreach ($mode in '--base','--extra','--validation','--challenge') {
  node scripts/check-desk-echo.mjs $mode --recorded
  if ($LASTEXITCODE) { throw $mode }
  node scripts/check-desk-echo.mjs $mode
  if ($LASTEXITCODE) { throw $mode }
}
```

Each mode plays six decoded replies through three simulated delay and gain patterns. The last three modes add noise. The challenge patterns were added after tuning. Count the shared echo-only controls once. The three recorded and two synthesized Stop samples repeat across conditions. The test fails on an echo-only pause, a pause before the interruption, or no pause by 500 ms. It measures input samples through the first virtual playback stop. Frame processing time is reported separately. In a paired comparison of the previous and optimized echo matcher, frames taking longer than the 20 ms input interval dropped from 225 to 0 out of 32,482. The highest per-run P95 went from 2.44 to 2.33 ms and the slowest frame from 36.23 to 15.59 ms. This test does not measure acoustic tails, browser AEC, semantic cancellation or live speaker diversity.

Add `--drift` to each recorded command to vary the playback clock by +80, −120 or +150 parts per million and apply soft saturation before mixing in the speaker. The fixed and drifting suites reuse the same three speakers. In the drifting suite the original desk paused on 3 of 72 echo-only cases. Refitting nearby delays before searching for new paths reduced this to 0 of 72. All 216 interruptions requested a pause within 400 ms on the input clock. In the paired drift runs, frames exceeding 20 ms fell from 226 to 0 out of 32,483. The highest per-run P95 went from 3.70 to 2.86 ms and the slowest frame from 38.53 to 15.55 ms. Add `--trace` to compare individual outcomes. All 576 cases across both suites matched the previous matcher, including pause times. Processing times depend on machine load.

## Measuring the output tail

For competing speakers, replace `--recorded` with `--overlap` across the same four modes, with and without `--drift`. In each suite the desk paused within 400 ms of Yes in 216/216 trials with 0/72 echo-only pauses. These use three repeated equal-peak pairs. In each suite 95 pauses preceded Stop, which starts 150 ms after Yes. The latest pause was 250 ms after Stop. A pause is reversible and does not establish keyword recognition.

Run `python scripts/check-acoustic-stop.py --replay` for the detector alone with the same recorded pairs and ONNX dependencies. It opens no devices. On December 19, wall times from the scheduled Stop onset to detection were 253, 642 and 336 ms. The command exited unsuccessfully because the second pair exceeded 500 ms. This isolates the keyword path and omits desk pause, ASR, speaker and microphone delays.

Run `python scripts/check-acoustic-stop.py --selftest` with FFmpeg, NumPy and SciPy. It opens no devices. The fixture includes silence, a delayed reflection, a background burst, invalid timestamps, dropped packets and a slow output path.

Only with prior consent from everyone present, on Windows with the default Realtek speaker already audible and Python sounddevice installed, use `python scripts/check-acoustic-stop.py --consent`. This plays three probes and briefly samples the microphone in memory. It leaves system audio settings unchanged. Check that all three measurements are valid. A playback timing fault invalidates the run.

The default probe cuts output on a timer. For a detector-triggered cutoff, add `--overlap` to `--consent`. This mode feeds equal-peak recorded Yes and Stop to the local keyword detector in complete 10 ms frames. Yes begins at 850 ms and Stop at 1000 ms after the playback request. Only the tagged reply goes to the speaker. The microphone measures that reply in raw mode. It does not feed the detector. This isolates the detector and output path from browser playback, input hardware latency and live conversation. A missing or premature trigger, invalid capture or total above 500 ms fails the run. The default input must be the microphone array. No fallback to processed audio is allowed.

The matched endpoint locates the end of the reference signal relative to the cutoff. Each 10 ms interval is compared with the larger of 5% of active RMS and twice the ambient RMS. Require 20 dB of contrast and reject any silent, discontinuous or mistimed WASAPI packet in the measurement window. Quiet here means below that threshold. Sustained quiet starts after the last above-threshold 10 ms interval in the following 900 ms, with at least 60 ms of quiet remaining. A late background sound can delay this conservative bound. A 30 ms matched endpoint can coexist with a 280 ms quiet time. Neither number measures the time from a participant starting to speak. Human onset, a live stop request and acoustic silence still need to be measured together.

## Alternate recordings from the same speakers

Run `python scripts/check-new-speakers.py --retakes` with both Speech Commands archives. Keep the original 24 speaker pairs, onset offsets and equal peaks. After excluding training speakers and duplicate audio, sort recordings by filename. Leave the first take in the original test. Swap only the Stop recording, then only the Yes recording, then play each alternate Yes alone. Error tuples give the zero-based pair index, alternate number starting at one and event times in milliseconds from clip start. Stop begins at 400 ms. A miss, early trigger, duplicate or isolated Yes trigger fails the command.

This is a keyword regression check on familiar voices. It does not run the desk or measure acoustic playback. The first run exposed one false trigger on 45 alternate Yes clips. Checking the two word detectors on the fallback path removed that trigger. Detection held at 47/57 with a different Stop and 40/45 with a different Yes. Three successful detections took an additional 80 ms. The command still fails on 15 mixed clips.
