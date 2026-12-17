# Optional local speaker desk

Experimental Windows setup. Start with the [text workflow](../README.md) to isolate installation and authorization from audio setup. These steps require a separate Forge deployment. The full desk setup has not been reproduced on a clean computer.

1. Clone [Vivic Live](https://github.com/ECdison6227/vivic-live) into `work/vivic-live` so that `work/vivic-live/vivic-live/src/session.ts` and `local/asr_server.py` exist under the same package. Install npm dependencies there.
2. In a Python virtual environment install `sherpa-onnx==1.13.6 websockets==13.1 faster-whisper==1.2.1 numpy scipy onnxruntime soundfile`. Extract the [streaming Paraformer model](https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-streaming-paraformer-bilingual-zh-en.tar.bz2) under `work/sherpa-onnx-streaming-paraformer-bilingual-zh-en`. Include encoder.int8.onnx, decoder.int8.onnx and tokens.txt. Cache [base.en](https://huggingface.co/Systran/faster-whisper-base.en) with `hf download Systran/faster-whisper-base.en --cache-dir work/relay-hf`.
3. Generate a Forge web trigger URL for `relay-voice` on your development installation and save the URL alone in `work/vivic-url.txt`. Never commit it. Run `./scripts/synthesize-reply.ps1` with Windows PowerShell and the Zira Desktop voice to generate the test reply.
4. From the root run `./scripts/start-vivic.ps1 -Mode Desk`. Follow the [pairing guide](../src/forge-app/RELAY-TEST.md). Start with a synthetic test file. The example files referenced in historical test notes are private fixtures and are omitted. Obtain consent from everyone before enabling a microphone. End the local session and disconnect in Jira.

The sender is limited to commands. Keep comment confirmation and handoff acceptance inside the signed-in Jira session.

## Reproduce the overlap benchmark

Put the TensorFlow Mini Speech Commands archive at `work/mini_speech_commands.zip`. Keep the archive intact. Use the same Python environment for the driver and for the Python subprocesses started by Node. From the repository root run

```sh
python scripts/check-stop-holdout.py --extra --full
python scripts/check-stop-holdout.py --extra --stream
```

Both commands select the same additional speakers, disjoint from the original regression group. The first checks complete clips. The second feeds 20 ms chunks in real time, with 15 mixed “yes” and “stop” turns followed by the 15 corresponding “yes” clips alone. Each turn lasts three seconds. The stop sample starts at 400 ms and the other speaker starts 50–250 ms earlier. The script reports missed pairs, false triggers, duplicate events and the first detector event relative to the stop sample. Indices start at zero. This measures the input stream position when the event arrives. It does not measure speaker silence or room echo. No Jira connection, microphone or audio output is required for this benchmark.
