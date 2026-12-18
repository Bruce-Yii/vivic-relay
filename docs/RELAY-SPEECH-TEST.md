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

Run `node scripts/check-desk-controls.mjs` from the root on Windows with Microsoft David Desktop installed. This uses synthetic speech, the local recognizer and the pinned Vivic session. It replaces the Forge connection and browser with test doubles. The sequence asks about blockers, pauses playback, acknowledges, resumes, asks about ownership and stops. A stop that arrives before the owner question finishes recognition must suppress the late answer. Run `node --test scripts/vivic-desk.test.mjs scripts/vivic-floor.test.mjs` for playback state and echo checks.

Say “Pause playback” to hold a summary and “Resume” to continue. The desk discards clips more than nine seconds old on resume. Ask the question again for a fresh answer. “Stop” discards the clip. None of these commands authorizes a write.

## Reproduce the overlap benchmark

Put the TensorFlow Mini Speech Commands archive at `work/mini_speech_commands.zip`. Keep the archive intact. Use the same Python environment for the driver and for the Python subprocesses started by Node. From the repository root run

```sh
python scripts/check-stop-holdout.py --extra --full
python scripts/check-stop-holdout.py --extra --stream
```

Both commands select the same additional speakers, disjoint from the original regression group. The first checks complete clips. The second feeds 20 ms chunks in real time, with 15 mixed “yes” and “stop” turns followed by the 15 corresponding “yes” clips alone. Each turn lasts three seconds. The stop sample starts at 400 ms and the other speaker starts 50–250 ms earlier. The script reports missed pairs, false triggers, duplicate events and the first detector event relative to the stop sample. Indices start at zero. This measures the input stream position when the event arrives. It does not measure speaker silence or room echo. No Jira connection, microphone or audio output is required for this benchmark.

For a second cohort, run `python scripts/check-stop-holdout.py --reserved --stream`. This skips both earlier cohorts and uses six additional pairs without repeating a speaker. Use `python scripts/check-stop-negatives.py` for the separate non-command regression. It checks 528 clips across seven labels and six local summary recordings. The 14 optional synthetic meeting phrases require Windows PowerShell and `scripts/synthesize-relay.ps1`. The synthetic phrases are also used in training. These clips measure isolated keyword false alarms, not acoustic echo cancellation. Separately run `python scripts/check-stop-negatives.py --ack-only` to force the secondary overlap detector on 75 standalone Yes clips at 640 ms, 1000 ms and the full padded duration. This bypasses the transcript gate and counts an alarm on any crop once per speaker.

To train the additional early detector, install PyTorch and ONNX, prepare the speech archive and synthetic phrases, and run `python scripts/train-stop.py --causal`. The final weights go to `work/stop-causal-1400.onnx`. The distributed model is `scripts/stop-causal.onnx`. For the additional streaming classifier run `python scripts/train-stop.py --streaming` and compare `work/stop-streaming.onnx` with the shipped `scripts/stop-streaming.onnx`. Both partial-word paths require mixed-speech evidence. Overriding a low meeting-context score requires strong agreement between three models. Existing full-word recognition remains available.

### Acknowledgments during playback

Run `python scripts/train-stop.py --affirmative` with the same local fixtures to train `work/affirmative.onnx`. The shipped model is `scripts/affirmative.onnx`. It classifies an onset-aligned segment as other speech, overlapping Stop and Yes, or isolated Yes. The training split excludes the original validation speakers and the six fixed replay speakers. A single aligned classifier cannot cancel playback by itself.

Train the two equal-level speech models separately with `python scripts/train-stop.py --paired` and `python scripts/train-stop.py --paired-guard`. They use the same speaker exclusions and different seeds. The second model includes competing non-command words mixed with Yes. Training writes `work/paired.onnx` and `work/paired-guard.onnx`. Train the residual network with `python scripts/train-stop.py --residual` to produce `work/early-residual.onnx`. The desk loads reviewed copies from `scripts/`. Neither training nor playback needs a paid service.

* The keyword worker checks audio prefixes from 480 to 800 ms at 80 ms intervals. The same evidence must hold for two consecutive prefixes. A change in the voting models cannot confirm a Stop. The original path requires both paired models above 0.90. A second path requires a residual network above 0.98 with at least one paired model above 0.50. A third requires the residual score above 0.80, the paired and affirmative scores above 0.90 and the competing-word model above 0.50. A confident ordinary Stop bypasses the mixture check. When the fallback relies on a partial word, it suppresses the vote if both the paired and competing-word models score the mixture very low.
* When the recognizer reports Yes or Yeah, the affirmative and paired models can corroborate a hidden command at 720 and 800 ms with a supporting vote from the competing-word model. Jointly low mixture scores suppress crop-based false alarms. Otherwise two crop classifiers must agree on four matching windows spanning at least two different end times, or the aligned mixture must be corroborated by four positive windows from the second crop classifier.
* Run `python scripts/test_stop_score.py` for timing and voting checks. Use `python scripts/check-stop-negatives.py --competing` to mix Yes with six other non-command labels at equal peaks in 72 trials. This test exercises the keyword worker only. It repeats recordings and can include the same voice in both channels. The separate `--ack-only` test forces the recognizer's Yes path. Report both failures independently. Use `python scripts/check-stop-negatives.py --prefix` to isolate prefix voting across the 620 controls at offsets of 0, 40, 80 and 120 samples. It disables the rolling keyword score for attribution and leaves onset detection active.

A quiet Yes can release a temporary hold while final transcription continues. The desk checks that the reply is current, the microphone has stayed quiet and no explicit pause or cancellation took precedence. This signal cannot change a proposal, accept responsibility or call Jira. The desk replay reports the pause and resume separately.

### Independent voices and desk playback

Save the unmodified [Speech Commands v0.02 test archive](https://storage.googleapis.com/download.tensorflow.org/data/speech_commands_test_set_v0.02.tar.gz) by Pete Warden and contributors ([CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)) as `work/speech_commands_test_set_v0.02.tar.gz`. With Python 3.11 or newer run `python scripts/check-new-speakers.py --trace --strict`. The script checks the archive digest, excludes all Mini Speech Commands speaker IDs and matching decoded waveforms, then selects 48 distinct speakers. Each of 24 equal-peak mixtures starts Yes 50–250 ms before Stop. The same 24 affirmations play again in isolation. The strict switch fails on a miss, duplicate, premature event, false stop, median above 500 ms or nearest-rank P95 above 900 ms. Run `python scripts/check-stop-holdout.py --combined --trace` for the pooled 15 + 6 gate. It runs the cohorts in separate processes and returns a nonzero status if the combined gate fails.

Run `python scripts/check-new-speakers.py --negatives` for a small independent check. It excludes the 48 speakers from the external replay before selecting six new Yes speakers and six other speakers saying Left, No, Up, Right, Down and Go. It checks the keyword worker on the six equal-peak mixtures and forces affirmative review of the six Yes recordings alone. This offline check does not measure speaker output or microphone echo.

For a desk check on Windows, run `node scripts/check-desk-controls.mjs` to generate the spoken question and then `python scripts/check-stop-holdout.py --reserved --stream --desk-stream`. Use Node 24. The desk JavaScript runs in a VM with virtual Web Audio, a simulated socket and a fixed Jira response. Vivic and the local recognizers process real-time frames. Check for exactly one cancellation and one Stop after each mixed onset. Stop starts at 400 ms. For an isolated Yes, the clock starts at the first nonzero PCM sample. The external controls retain their original 50–250 ms lead. The report includes this onset as offsetMs. A negative pause time can reflect the earlier Yes. Only the current reply contributes to pauseMs, cancelMs and stopMs. Timing comparisons precede rounding. Count temporary pauses on affirmations separately from discarded replies. The virtual source does not end on its own. This probe cannot measure physical speaker silence or microphone echo.

To compare levels on the same 24 pairs, run `python scripts/check-new-speakers.py --equal-rms`. Each word has the same energy over one second from its trimmed onset, including zero padding. A common gain keeps the sum below full scale. The control keeps the same Yes waveform as its mixture. The default run still matches peaks. Neither condition measures perceived loudness or room acoustics. Report these runs separately. Add `--desk-stream` to include virtual playback.

For the external set run `python scripts/check-new-speakers.py --desk-stream`. This repeats the question before all 24 mixtures and 24 isolated affirmations. Read the per-case `reasons` even when the gate exits with an error. A temporary pause followed by a resume is a failure for a Stop mixture. For an isolated affirmation, `resumeMs` measures from speech onset to the first resume of the current summary. An uninterrupted reply has no resume delay to report. The event list distinguishes a resume request from actual virtual playback. The number in a `final-through-` or `soft-through-` event is the absolute input position in milliseconds covered by that request. Other event times are relative to the inserted word. A delayed acknowledgment or question cannot release a hold on a newer speaker.

An early acknowledgment can release a temporary hold after 640–800 ms if the recognizer heard Yes or Yeah and the last six frames were quiet. All four acoustic classifiers must favor a solo voice and at least two must give it 80% confidence. This decision cannot override a manual pause, restore a discarded summary or change the transcript. Run `python scripts/check-new-speakers.py --ack-release` to force the affirmative condition across four alignments of the 45 mixed and 45 isolated recordings. This probes the new decision in isolation. A later transcript decision can still be wrong.

### Decoder load

For faster short-turn checks, you can also cache the optional [tiny.en model](https://huggingface.co/Systran/faster-whisper-tiny.en) with `hf download Systran/faster-whisper-tiny.en --cache-dir work/relay-hf` before starting the desk. The tested tiny.en snapshot was `0d3d19a32d3338f10357c0889762bd8d64bbdeba`. Keep base.en installed. With one ASR thread Relay attempts the smaller decoder for segments up to two seconds. Only short playback controls, simple acknowledgments and follow-up questions can take this path. Other candidates are decoded again from the original audio with base.en. Missing local weights leave base.en in use. The live recognizer never downloads a model.

With multiple ASR threads the optional tiny.en model checks a suspected mixture in parallel after 480 ms of speech. Its only usable output is an English Yes or Yeah hint. For an interruption the 640 ms acoustic check must be undecided, followed by corroboration at 800 ms. A late result uses the same fixed audio prefix and expires after 1100 ms. The hint cannot replace the transcript, resume playback or post to Jira. Set `RELAY_SHORT_ASR=0` before starting to disable the optional model.

Run `python scripts/check-stop-negatives.py --late-probe` to force a positive English hint on 620 non-command cases at four frame alignments. This isolates the new path. It cannot certify the separate keyword worker or final transcript review.

Set `RELAY_SHORT_ASR=0` to compare with base.en alone. Set `RELAY_ASR_PROFILE=1` to report per-turn voice activity detection, decoding and overlap check times on standard error. These profile lines contain timings and sequence numbers only.

The local decoder uses up to three threads. With only two logical processors available it uses one thread, greedy decoding and no speculative second pass. The Windows sender requests above-normal priority only for the speech child when more than one decoder thread is available. On a busy CPU the upstream short-word filter can discard delayed acknowledgments. Relay retains a local final only for a short affirmative with sustained speech in its original audio interval, tags it as local ASR, and counts recoveries in the replay report. Finite offline input waits up to 20 seconds for the recognizer to drain. Under simultaneous decoding load, a later stop may supersede resume before transcription completes. The six-turn probe deliberately flags that missed resume. Stop still wins.

The 12-turn fixed replay reports two separate counts. Text controls are recognized from the transcript alone. Playback stops also include an acoustic keyword in the exact time span of a short overlapping affirmative. Relay preserves the original words even when the detector stops playback. This evidence cannot create a Jira proposal or accept one. The timing column measures the input stream, not physical speaker silence.

### Repeat the checks

Run `python scripts/test_check_overlap_stream.py` for offline metric tests. With local speech fixtures installed, run `python scripts/check-stop-holdout.py --extra --stream` and then `python scripts/check-stop-holdout.py --reserved --stream`. Add `--trace` for per-event sample positions. For first hits over 900 ms the report shows the detection path, the sample offset from the start of Stop and the additional input consumed before the event was observed. Recognition and buffering can both contribute to the latter. These values cannot measure physical silence. Count missed pairs separately. P95 uses nearest rank across first hits. A successful replay process only means the measurement finished.

On Windows with the local models, Microsoft David Desktop and Python psutil installed, run `python scripts/check-desk-load.py` separately. It runs three six-turn replays on two logical processors with a competing worker, checks that no reply arrives after Stop and reports the load as a percentage of one processor. The desk transport and Jira replies are simulated.

Read `PCM input lag ms` as the difference between the scheduled and actual delivery time of each 20 ms frame. The report shows the 95th percentile, maximum and last frame. A late sender can make the decoder appear faster by stretching the replay. Inspect this line alongside `keyword`, `final control` and the returned clips. A cancelled owner query means Stop arrived before the answer could be played. Report cancellations separately from completed answers. None of these timestamps measure speaker silence.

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

Each mode plays six decoded replies through three simulated delay and gain patterns. The last three modes add noise. The challenge patterns were added after tuning. Count the shared echo-only controls once. The three recorded and two synthesized Stop samples repeat across conditions. The test fails on an echo-only pause, a pause before the interruption, or no pause by 500 ms. It measures input samples through the first virtual playback stop. Frame processing time is reported separately. On the development machine the worst run had a 2.45 ms frame P95 and an individual frame reached 39.56 ms, exceeding the 20 ms input interval. This test does not measure acoustic tails, browser AEC, semantic cancellation or live speaker diversity.
