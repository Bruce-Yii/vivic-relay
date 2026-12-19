import unittest
from pathlib import Path
from overlap_metrics import nearest_rank, holdout_stats, passes_replay

SOURCE = Path(__file__).with_name("check-overlap-stream.py")

def action(case, offset_ms, case_ms=3000, onset_ms=400, kind='keyword'):
    """One 'Timing ...' log row: sample position first, then event position."""
    return ['Timing', 'x', kind, case * case_ms + onset_ms + offset_ms,
            case * case_ms + onset_ms + offset_ms]


class DeskTimingTest(unittest.TestCase):
    def test_cross_pairs_keep_each_yes_lead_and_exclude_original_partners(self):
        import numpy as np
        import runpy
        render=runpy.run_path(str(SOURCE.with_name('check-new-speakers.py')))['cross_pairs']
        stops=[np.full(3000,.6) for _ in range(3)]
        voices=[np.full(3000,.55) for _ in range(3)]
        rows=list(render(stops,voices))
        self.assertEqual({(i,j) for i,j,_,_ in rows},{(i,j) for i in range(3) for j in range(3) if i!=j})
        self.assertEqual(len(rows),6)
        for i,j,mix,control in rows:
            self.assertEqual(np.flatnonzero(control)[0],6400-(j+1)*800)
            self.assertEqual(np.flatnonzero(mix!=control)[0],6400)
            self.assertAlmostEqual(np.max(mix),.98)
        with self.assertRaises(ValueError):list(render(stops,voices[:-1]))

    def test_aligned_control_changes_only_the_yes_start_and_checks_pcm(self):
        import numpy as np
        from overlap_metrics import match_control_leads
        yes=np.zeros(48000)
        yes[6400:15000]=.2
        x=np.zeros(48000)
        x[6400:8500]=.3
        cases=[x+np.roll(yes,-800),x+np.roll(yes,-1600),yes,yes]
        original=np.array(cases)
        aligned=match_control_leads(cases)
        np.testing.assert_array_equal(original,cases)
        np.testing.assert_array_equal(aligned[:2],original[:2])
        for i in range(2):
            np.testing.assert_array_equal(aligned[i+2],np.roll(yes,-800*(i+1)))
        for position in (5599,6400,7000):
            invalid=original.copy()
            invalid[0,position]={5599:.2,6400:.2,7000:1.1}[position]
            with self.assertRaises(ValueError):
                match_control_leads(invalid)

    def test_quantized_pairs_require_exact_second_voice_onset(self):
        import runpy
        import numpy as np
        pack=runpy.run_path(str(SOURCE.with_name('check-new-speakers.py')))['paired_pcm']
        control=np.zeros(48000)
        control[1000:9000]=.2
        mixed=control.copy()
        mixed[6400]+=.1
        self.assertEqual(len(pack([mixed,control])),192000)
        for pos in (6399,6400,6401):
            wrong=control.copy()
            wrong[pos]+=1e-12 if pos==6400 else .1
            with self.assertRaises(ValueError):
                pack([wrong,control])

    def test_pairs_stay_aligned_when_the_first_speaker_moves(self):
        import runpy
        render=runpy.run_path(str(SOURCE.with_name('check-new-speakers.py')))['desk_timing_cases']
        def clips(*,lead_adjustment_ms):
            return [(lead_adjustment_ms,i) for i in range(48)]
        items=render(clips)
        expected=[(delta,i) for delta in (-25,25) for i in (0,1,4,16,17)]
        self.assertEqual(items[:10],expected)
        self.assertEqual(items[10:],[(d,i+24) for d,i in expected])
        with self.assertRaises(ValueError):
            render(lambda **kw: [None]*47)


class NoisyStopTest(unittest.TestCase):
    def test_remove_partner_and_keep_tail_at_original_time(self):
        import runpy
        import numpy as np
        render = runpy.run_path(str(SOURCE.with_name('check-new-speakers.py')))['noisy_stop']
        noise = np.full(16000, -42, dtype=np.int16)
        yes = np.zeros(48000)
        yes[3500:9100] = .3
        mix = yes.copy()
        mix[[6400, 22399]] += .25
        expected = np.full(32000, -700.0)
        expected[[6400, 22399]] += .25 * 32767
        np.testing.assert_allclose(render(noise, mix, yes), expected)
        with self.assertRaises(ValueError):
            render(noise * 0, mix, yes)
        with self.assertRaises(ValueError):
            render(noise, mix[:16000], yes)

    def test_apply_identical_clipping_protection_to_noise_and_speech(self):
        import runpy
        import numpy as np
        render = runpy.run_path(str(SOURCE.with_name('check-new-speakers.py')))['noisy_stop']
        mix = np.zeros(48000)
        mix[6400] = 1
        actual = render(np.ones(16000), mix, np.zeros_like(mix))
        self.assertAlmostEqual(actual[6400], 32767)
        self.assertAlmostEqual(actual[0], 700 * 32767 / (32767 + 700))


class NearestRankTest(unittest.TestCase):
    def test_summary_reports_failure_even_with_fast_hits(self):
        from overlap_metrics import replay_summary
        a=holdout_stats([action(i,320) for i in range(13)],15)
        b=holdout_stats([action(i,420) for i in range(6)],6)
        text=replay_summary(a,b)
        self.assertIn("gate FAIL hits 19 / 21 missed 2",text)
        self.assertIn("first hits only: median ms 320 p95 ms 420",text)
        self.assertIn("gate PASS hits 6 / 6",replay_summary(b))
        self.assertIn("gate FAIL hits 0 / 6 missed 6",replay_summary(holdout_stats([],6)))

    def test_empty_sample_is_none(self):
        self.assertIsNone(nearest_rank([], 95))

    def test_single_value(self):
        self.assertEqual(nearest_rank([7], 95), 7)

    def test_p95_of_three_takes_the_top(self):
        self.assertEqual(nearest_rank([300, 900, 500], 95), 900)

    def test_p95_of_twenty_is_the_nineteenth(self):
        self.assertEqual(nearest_rank(list(range(1, 21)), 95), 19)

    def test_p95_of_thirty_is_the_twenty_ninth(self):
        self.assertEqual(nearest_rank(list(range(1, 31)), 95), 29)

    def test_p100_is_the_maximum(self):
        self.assertEqual(nearest_rank([4, 9, 1], 100), 9)

    def test_percentile_is_clamped(self):
        self.assertEqual(nearest_rank([4, 9, 1], 0), 1)
        self.assertEqual(nearest_rank([4, 9, 1], 150), 9)

    def test_input_is_not_reordered(self):
        values = [3, 1, 2]
        nearest_rank(values, 95)
        self.assertEqual(values, [3, 1, 2])


class HoldoutStatsTest(unittest.TestCase):
    def test_frame_ending_at_onset_contains_no_stop_samples(self):
        row = action(1, 0)
        row[4] += 80
        result = holdout_stats([action(0, 300), row], 2)
        self.assertEqual(result['premature'], [1])
        self.assertEqual(result['missed'], [1])
        self.assertFalse(passes_replay(result))

    def test_before_stop_is_not_a_hit_even_when_delivery_is_late(self):
        row = action(0, -10)
        row[4] += 100
        result = holdout_stats([row], 1)
        self.assertEqual(result['premature'], [0])
        self.assertEqual(result['hits'], 0)
        self.assertFalse(passes_replay(result))

    def test_gate_pools_samples_and_rejects_errors(self):
        fast = holdout_stats([action(0, 400), action(1, 500)], 2)
        self.assertTrue(passes_replay(fast, holdout_stats([action(0, 900)], 1)))
        self.assertFalse(passes_replay(fast, holdout_stats([action(0, 901)], 1)))
        self.assertFalse(passes_replay(holdout_stats([action(0, 501)], 1)))
        for rows in ([], [action(0, 200), action(0, 300)], [action(0, 200), action(1, 300)]):
            self.assertFalse(passes_replay(fast, holdout_stats(rows, 1)))

    def test_all_hits(self):
        stats = holdout_stats([action(0, 300), action(1, 500), action(2, 900)], pairs=3)
        self.assertEqual(stats['hits'], 3)
        self.assertEqual(stats['missed'], [])
        self.assertEqual(stats['duplicates'], 0)
        self.assertEqual(stats['false_hits'], [])
        self.assertEqual(stats['p95'], 900)
        self.assertEqual(stats['max'], 900)
        self.assertEqual(stats['matched'], {0: 300, 1: 500, 2: 900})

    def test_missed_case(self):
        stats = holdout_stats([action(0, 300), action(2, 900)], pairs=3)
        self.assertEqual(stats['hits'], 2)
        self.assertEqual(stats['missed'], [1])
        self.assertEqual(stats['p95'], 900)

    def test_duplicate_keeps_first_event(self):
        stats = holdout_stats([action(0, 300), action(0, 900), action(1, 500)], pairs=2)
        self.assertEqual(stats['duplicates'], 1)
        self.assertEqual(stats['hits'], 2)
        self.assertEqual(stats['matched'], {0: 300, 1: 500})
        self.assertEqual(stats['p95'], 500)

    def test_false_positive_on_yes_only_case(self):
        stats = holdout_stats([action(0, 300), action(1, 500), action(2, 120),
                               action(3, 100)], pairs=2)
        self.assertEqual(stats['false_hits'], [0, 1])
        self.assertEqual(stats['hits'], 2)
        self.assertEqual(stats['missed'], [])
        self.assertEqual(stats['p95'], 500)

    def test_zero_hits_is_distinguished(self):
        stats = holdout_stats([], pairs=4)
        self.assertEqual(stats['hits'], 0)
        self.assertEqual(stats['missed'], [0, 1, 2, 3])
        self.assertIsNone(stats['p95'])
        self.assertIsNone(stats['max'])
        self.assertEqual(stats['latencies'], [])

    def test_only_false_positives_reports_zero_hits(self):
        stats = holdout_stats([action(4, 100)], pairs=2)
        self.assertEqual(stats['hits'], 0)
        self.assertIsNone(stats['p95'])
        self.assertIsNone(stats['max'])
        self.assertEqual(stats['false_hits'], [2])

    def test_matches_original_expressions(self):
        actions = [action(0, 300), action(0, 350), action(1, 700), action(4, 120)]
        pairs = 3
        stats = holdout_stats(actions, pairs)
        indices = [int(row[3]) // 3000 for row in actions]
        delays = {}
        for index, row in zip(indices, actions):
            delays.setdefault(index, int(row[4]) - 3000 * index - 400)
        self.assertEqual(stats['indices'], indices)
        self.assertEqual(stats['delays'], delays)
        self.assertEqual(stats['missed'], sorted(set(range(pairs)) - set(indices)))
        self.assertEqual(stats['false_hits'], [i - pairs for i in indices if i >= pairs])
        self.assertEqual(stats['duplicates'], len(indices) - len(delays))
        self.assertEqual(stats['matched'], {k: v for k, v in delays.items() if k < pairs})

    def test_overlap_rows_count_as_events(self):
        stats = holdout_stats([action(0, 250, kind='overlap')], pairs=1)
        self.assertEqual(stats['hits'], 1)
        self.assertEqual(stats['matched'], {0: 250})


class SlowHitTest(unittest.TestCase):
    def test_first_hit_is_split_at_sample_position(self):
        row=action(1,1040,kind='overlap')
        row[4]+=540
        stats=holdout_stats([action(0,900),row,action(1,1800)],pairs=2)
        self.assertEqual(stats['slow'],{1:{'path':'overlap','sample_ms':1040,
                         'additional_stream_ms':540,'total_ms':1580}})
        self.assertEqual(stats['duplicates'],1)

    def test_premature_and_controls_are_not_slow_hits(self):
        row=action(0,-10)
        row[4]+=1500
        stats=holdout_stats([row,action(1,1300)],pairs=1)
        self.assertEqual(stats['slow'],{})
        self.assertFalse(passes_replay(stats))


class MatchedLevelTest(unittest.TestCase):
    def test_boundary_audit_keeps_all_inputs_and_counts_zero_padded_cuts(self):
        import contextlib
        import io
        import runpy
        import numpy as np
        api = runpy.run_path(str(SOURCE.with_name('check-new-speakers.py')))
        cut = np.pad(np.full(160, -32768, dtype=np.int16), (600, 480))
        fading = np.concatenate([np.ones(160), np.full(160, .03)])
        self.assertEqual(api['tail_level'](cut), 1.)
        self.assertAlmostEqual(api['tail_level'](fading), .03)
        original = cut.copy()
        with contextlib.redirect_stdout(io.StringIO()) as capture:
            api['audit_endings']([fading,cut], [fading,fading])
        np.testing.assert_array_equal(cut, original)
        self.assertIn('{1: 1.0}', capture.getvalue())
        self.assertIn('{}', capture.getvalue())

    def test_peak_mix_preserves_both_voices_and_control_without_clipping(self):
        import runpy
        import numpy as np
        fit=runpy.run_path(str(SOURCE.with_name('check-new-speakers.py')))['fit_peak']
        yes=np.array([.6,-.6,0.])
        stop=np.array([.6,.4,-.5])
        mix,control=fit(yes+stop,yes)
        self.assertAlmostEqual(abs(mix).max(),.98)
        np.testing.assert_allclose(control,yes*(.98/1.2))
        np.testing.assert_allclose(mix-control,stop*(.98/1.2))
        self.assertIs(fit(stop,yes)[0],stop)
        self.assertIs(fit(stop,yes)[1],yes)

    def test_equal_rms_for_different_word_lengths_without_clipping(self):
        import runpy
        import numpy as np
        match = runpy.run_path(str(SOURCE.with_name('check-new-speakers.py')))['equal_rms_pair']
        a, b = match(np.array([1., -1.]), np.full(16000, .02))
        self.assertAlmostEqual(np.mean(np.pad(a, (0,15998))**2), np.mean(b**2), places=12)
        self.assertLess(np.max(abs(a)) + np.max(abs(b)), 1.)
        for bad in (np.zeros(1), np.ones(16001), np.array([np.nan])):
            with self.assertRaises(ValueError):
                match(a, bad)


class OriginalOutputTest(unittest.TestCase):
    def test_original_prints_are_preserved(self):
        text = SOURCE.read_text(encoding='utf-8')
        for line in ("print('overlap',pairs-len(missed),'/',pairs,'missed',missed)",
                     "print('yes-only triggers',false_hits,'duplicates',len(indices)-len(delays),",
                     "print('first event from stop onset, stream ms',matched)",
                     "if matched:print('median ms',np.median(list(matched.values())))"):
            self.assertIn(line, text)

    def test_zero_hit_marker_exists(self):
        self.assertIn('zero holdout hits: latency p95 and max undefined',
                      SOURCE.read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()
