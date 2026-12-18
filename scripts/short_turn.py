"""Bound the optional low-CPU decoder to short conversational turns."""
import re

SHORT_TURN = re.compile(
    r"(?:stop|pause|resume|continue|hold on|wait)(?: playback| speaking)?[.!]?"
    r"|(?:ok(?:ay)?|sounds good|got it|all right)[.!]?"
    r"|(?:who|what|which|where|when|how|why)\b[^.?!]*\?", re.I)


def decode_turn(audio, transcribe, normal, compact):
    # Recheck ambiguous speech on the same 16 kHz PCM. Never repair the
    # wake word in text or splice guesses from separate recognizers.
    if compact is not None and len(audio) <= 2 * 16000:
        candidate = transcribe(compact, audio)
        if SHORT_TURN.fullmatch(candidate):
            return candidate
    return transcribe(normal, audio)
