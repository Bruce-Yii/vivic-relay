import unittest
from unittest.mock import Mock
import numpy as np
from short_turn import decode_turn, trim_unconfirmed, TurnPreview


class ShortTurnTest(unittest.TestCase):
    def test_short_probe_survives_empty_vad_scans_across_silence_boundary(self):
        for age in (20, 480, 540, 640, 800, 1000, 1180):
            with self.subTest(age=age):
                self.assertFalse(trim_unconfirmed((1040+age)*32, (4300+age)*32, 4300*32))

    def test_unconfirmed_noise_and_silence_still_expire(self):
        self.assertTrue(trim_unconfirmed(2240*32, 5500*32, 4300*32))
        self.assertTrue(trim_unconfirmed(1260*32, 5500*32, None))
        self.assertFalse(trim_unconfirmed(1000*32, 5500*32, None))

    def run_turn(self, candidate, expected_models, size=16000, compact='tiny'):
        pcm = bytearray(size)
        calls = []

        def transcribe(model, audio):
            self.assertIs(audio, pcm)
            calls.append(model)
            return candidate if model == 'tiny' else 'original transcript'

        result = decode_turn(pcm, transcribe, 'base', compact)
        self.assertEqual(calls, expected_models)
        self.assertEqual(result, candidate if calls[-1] == 'tiny' else 'original transcript')

    def test_fast_turns_preserve_literal_text(self):
        for text in ('Stop.', 'Resume!', 'Sounds good.', 'Who owns it?', 'Pause playback.'):
            self.run_turn(text, ['tiny'], 32000)

    def test_ambiguous_overlap_and_wake_words_use_original_pcm(self):
        for text in ('', 'Hey really, what is blocking us?', 'Yes.', "It's done.",
                     'I can stop.', 'Yeah, stop.', 'Wait, Android only.', 'Stop. Why?'):
            self.run_turn(text, ['tiny', 'base'])

    def test_long_turns_skip_second_model(self):
        self.run_turn('Stop.', ['base'], 32001)

    def test_missing_optional_model(self):
        self.run_turn('Stop.', ['base'], compact=None)


class TurnPreviewTest(unittest.IsolatedAsyncioTestCase):
    async def test_identical_confirmed_span_reuses_one_decode(self):
        audio = np.ones(10240, dtype=np.float32)
        decode = Mock(return_value="Yes.")
        preview = TurnPreview(decode)
        preview.start(audio)
        preview.start(audio)
        text, cost, reused = await preview.finish(audio.copy())
        self.assertEqual(text, "Yes.")
        self.assertTrue(reused)
        self.assertGreaterEqual(cost, 0)
        decode.assert_called_once()
        self.assertIsNone(preview.samples)
        self.assertIsNone(preview.pending)

    async def test_correction_or_one_changed_sample_invalidates_preview(self):
        for extra in (0, 320):
            audio = np.zeros(10240, dtype=np.float32)
            decode = Mock(side_effect=["Yes.", "Wait, Android only."])
            preview = TurnPreview(decode)
            preview.start(audio)
            await preview.pending
            audio[-1] = .2
            text, _, reused = await preview.finish(np.pad(audio, (0, extra)))
            self.assertEqual(text, "Wait, Android only.")
            self.assertFalse(reused)
            self.assertEqual(decode.call_count, 2)

    async def test_failed_preview_is_not_a_final_or_a_control(self):
        audio = np.zeros(6400, dtype=np.float32)
        preview = TurnPreview(Mock(side_effect=[RuntimeError(), "Stop."]))
        preview.start(audio)
        text, _, reused = await preview.finish(audio)
        self.assertEqual(text, "Stop.")
        self.assertFalse(reused)

    async def test_discarded_result_cannot_reach_next_turn(self):
        audio = np.zeros(6400, dtype=np.float32)
        preview = TurnPreview(Mock(side_effect=["Stop.", "Yes."]))
        preview.start(audio)
        await preview.pending
        preview.discard()
        text, _, reused = await preview.finish(audio)
        self.assertEqual(text, "Yes.")
        self.assertFalse(reused)


if __name__ == '__main__':
    unittest.main()
