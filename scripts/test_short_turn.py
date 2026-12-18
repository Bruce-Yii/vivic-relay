import unittest
from short_turn import decode_turn


class ShortTurnTest(unittest.TestCase):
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


if __name__ == '__main__':
    unittest.main()
