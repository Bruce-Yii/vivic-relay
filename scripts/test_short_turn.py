import unittest
from unittest.mock import Mock
import numpy as np
from short_turn import bounded_turn, buffered_onset, decode_turn, trim_unconfirmed, TurnPreview


class ShortTurnTest(unittest.TestCase):
    def test_buffered_voice_keeps_the_original_frame_clock(self):
        voice = np.full(320, 1800, dtype='<i2').tobytes()
        for fragment in (0, 2, 256, 638):
            tail = voice[:fragment] + bytes(3*640) + voice + voice + bytes(640)
            self.assertEqual(buffered_onset(tail, 8000*32), 7940*32)

    def test_boundary_fragment_and_quiet_tail_do_not_start_a_probe(self):
        quiet = np.full(320, 320, dtype='<i2').tobytes()
        fragment = np.full(319, 20000, dtype='<i2').tobytes()
        for tail in (b'', fragment, fragment + quiet, quiet * 12):
            self.assertIsNone(buffered_onset(tail, 4000*32))

    def test_partial_last_frame_is_not_an_early_trigger(self):
        speech = np.full(320, 2400, dtype='<i2').tobytes()
        self.assertIsNone(buffered_onset(bytes(1920) + speech + speech[:320], 2880))
        self.assertEqual(buffered_onset(bytes(1920) + speech*2, 3200), 1920)

    def test_previous_voice_and_click_do_not_steal_a_later_onset(self):
        loud = np.full(320, 2400, dtype='<i2').tobytes()
        tail = loud*2 + bytes(1920) + loud + bytes(1920)
        self.assertIsNone(buffered_onset(tail, len(tail)))
        self.assertEqual(buffered_onset(tail + loud*2, len(tail)+1280), len(tail))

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


class BoundedTurnTest(unittest.TestCase):
    class Decoder:
        def __init__(self, name):
            self.name = name

        def encode(self, features):
            return features

    def check_turn(self, size, candidate, model):
        audio = np.arange(size, dtype=np.float32)
        base, tiny = self.Decoder("base"), self.Decoder("tiny")
        matrix = np.arange(80*3000, dtype=np.float32).reshape(80, 3000)
        seen = []

        def transcribe(decoder, pcm):
            self.assertIs(pcm, audio)
            self.assertIsNot(decoder, base)
            self.assertIsNot(decoder, tiny)
            seen.append(decoder.name)
            encoded = decoder.encode(matrix)
            self.assertTrue(encoded.flags.c_contiguous)
            np.testing.assert_array_equal(encoded, matrix[:, :1500])
            return candidate

        result = bounded_turn(audio, transcribe, base, tiny)
        self.assertEqual(seen, [model] if model else [])
        for decoder in (base, tiny):
            self.assertIs(decoder.encode(matrix), matrix)
        return result

    def test_preserve_audio_and_encoder_for_both_paths(self):
        for size, text, name in [(32000, "Resume.", "tiny"),
                                 (32001, "Relay, who owns it?", "base"),
                                 (64000, "Hey Vivic, what is blocking us?", "base")]:
            self.assertEqual(self.check_turn(size, text, name), text)

    def test_ambiguous_commands_and_plans_must_use_regular_decode(self):
        for size, text, name in [(0, "", None), (64001, "Relay, who owns it?", None),
                                 (32000, "Stop. Cancel Android.", "tiny"),
                                 (24000, "Yes.", "tiny"), (24000, "Resume. //", "tiny"),
                                 (42000, "Hey really, what is blocking us?", "base"),
                                 (42000, "What is blocking us?", "base"),
                                 (42000, "Stop.", "base"), (42000, "Android at 5%.", "base")]:
            self.assertIsNone(self.check_turn(size, text, name))

    def test_incompatible_encoder_and_absent_tiny_use_regular_path(self):
        base = self.Decoder("base")
        transcribe = Mock(side_effect=RuntimeError("fixed encoder length"))
        self.assertIsNone(bounded_turn(bytes(32000), transcribe, base, None))
        transcribe.assert_not_called()
        self.assertIsNone(bounded_turn(bytes(48000), transcribe, base, None))
        transcribe.assert_called_once()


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
