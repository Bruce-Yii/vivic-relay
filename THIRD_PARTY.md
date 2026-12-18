# Dependencies and attribution

- [Vivic Live](https://github.com/ECdison6227/vivic-live) supplies the session runtime for the optional local sender. See the retained [turn code license](src/forge-app/src/vivic/LICENSE) and [desk license](scripts/desk/LICENSE). The upstream session runtime must be installed separately.
- The small local stop classifiers use examples from Pete Warden and contributors, [Speech Commands](https://www.tensorflow.org/datasets/catalog/speech_commands), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The training scripts extract features and train classifiers. The original recordings are excluded.
- Local recognition requires separate downloads of the Sherpa ONNX Paraformer model and Systran faster-whisper-base.en. The optional short-turn and early English checks also use Systran faster-whisper-tiny.en. Check the corresponding upstream model terms before distribution.
- The Forge application uses the dependencies pinned in its npm lockfile. Their respective licenses apply.
