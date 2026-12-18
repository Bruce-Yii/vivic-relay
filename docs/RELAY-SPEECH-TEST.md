# Optional local speaker desk

Experimental Windows setup. Start with the [text workflow](../README.md) to isolate installation and authorization from audio setup. These steps require a separate Forge deployment. The full desk setup has not been reproduced on a clean computer.

1. From the repository root, run `./scripts/start-vivic.ps1 -Mode InstallBase` with Git, Node 24 and npm. This installs [Vivic Live at ae2f295f2](https://github.com/ECdison6227/vivic-live/commit/ae2f295f2839de48c97b878e172ff9683eecc11a) under `work/vivic-live/ae2f295f2`. Earlier installations are kept separately.
2. In a Python virtual environment install `sherpa-onnx==1.13.6 websockets==13.1 faster-whisper==1.2.1 numpy scipy onnxruntime soundfile`. Extract the [streaming Paraformer model](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-paraformer-bilingual-zh-en.tar.bz2) under `work/sherpa-onnx-streaming-paraformer-bilingual-zh-en`. Include encoder.int8.onnx, decoder.int8.onnx and tokens.txt. Cache [base.en](https://huggingface.co/Systran/faster-whisper-base.en) with `hf download Systran/faster-whisper-base.en --cache-dir work/relay-hf`.
3. Generate a Forge web trigger URL for `relay-voice` on your development installation and save the URL alone in `work/vivic-url.txt`. Never commit it. Run `./scripts/synthesize-reply.ps1` with Windows PowerShell and the Zira Desktop voice to generate the test reply.
4. From the root run `./scripts/start-vivic.ps1 -Mode Desk`. Follow the [pairing guide](../src/forge-app/RELAY-TEST.md). Start with a synthetic test file. The example files referenced in historical test notes are private fixtures and are omitted. Obtain consent from everyone before enabling a microphone. End the local session and disconnect in Jira.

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

For a second cohort, run `python scripts/check-stop-holdout.py --reserved --stream`. This skips both earlier cohorts and uses six additional pairs without repeating a speaker. Use `python scripts/check-stop-negatives.py` for the separate non-command regression. It checks 528 clips across seven labels and six local summary recordings. The 14 optional synthetic meeting phrases require Windows PowerShell and `scripts/synthesize-relay.ps1`. These clips measure isolated keyword false alarms, not acoustic echo cancellation.

To train the additional early detector, install PyTorch and ONNX, prepare the speech archive and synthetic phrases, and run `python scripts/train-stop.py --causal`. The final weights go to `work/stop-causal-1400.onnx`. The distributed model is `scripts/stop-causal.onnx`. The partial-word path requires independent confirmation from the mixed-speech model and the meeting-context model. Existing full-word recognition remains available.

### Decoder load

For two logical processors, you can also cache the optional [tiny.en model](https://huggingface.co/Systran/faster-whisper-tiny.en) with `hf download Systran/faster-whisper-tiny.en --cache-dir work/relay-hf` before starting the desk. The tested tiny.en snapshot was `0d3d19a32d3338f10357c0889762bd8d64bbdeba`. Keep base.en installed. Relay attempts the smaller decoder only for segments up to two seconds on one ASR thread. Only short playback controls, simple acknowledgments and follow-up questions can take this path. Other candidates are decoded again from the original audio with base.en. Missing local weights leave base.en in use. The live recognizer never downloads a model.

Set `RELAY_SHORT_ASR=0` to compare with base.en alone. Set `RELAY_ASR_PROFILE=1` to report per-turn voice activity detection, decoding and overlap check times on standard error. These profile lines contain timings and sequence numbers only.

The local decoder uses up to three threads. With only two logical processors available it uses one thread, greedy decoding and no speculative second pass. The Windows sender requests above-normal priority only for the speech child when more than one decoder thread is available. On a busy CPU the upstream short-word filter can discard delayed acknowledgments. Relay retains a local final only for a short affirmative with sustained speech in its original audio interval, tags it as local ASR, and counts recoveries in the replay report. Finite offline input waits up to 20 seconds for the recognizer to drain. Under simultaneous decoding load, a later stop may supersede resume before transcription completes. The six-turn probe deliberately flags that missed resume. Stop still wins.

The 12-turn fixed replay reports two separate counts. Text controls are recognized from the transcript alone. Playback stops also include an acoustic keyword in the exact time span of a short overlapping affirmative. Relay preserves the original words even when the detector stops playback. This evidence cannot create a Jira proposal or accept one. The timing column measures the input stream, not physical speaker silence.

### Repeat the checks

Run `python scripts/test_check_overlap_stream.py` for offline metric tests. With local speech fixtures installed, run `python scripts/check-stop-holdout.py --extra --stream` and then `python scripts/check-stop-holdout.py --reserved --stream`. Add `--trace` for per-event sample positions. Count missed pairs separately. P95 uses nearest rank across first hits. A successful replay process only means the measurement finished.

On Windows with the local models, Microsoft David Desktop and Python psutil installed, run `python scripts/check-desk-load.py` separately. It runs three six-turn replays on two logical processors with a competing worker, checks that no reply arrives after Stop and reports the load as a percentage of one processor. The desk transport and Jira replies are simulated.

Read `PCM input lag ms` as the difference between the scheduled and actual delivery time of each 20 ms frame. The report shows the 95th percentile, maximum and last frame. A late sender can make the decoder appear faster by stretching the replay. Inspect this line alongside `keyword`, `final control` and the returned clips. A cancelled owner query means Stop arrived before the answer could be played. Report cancellations separately from completed answers. None of these timestamps measure speaker silence.
