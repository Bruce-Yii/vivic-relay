"""Local keyword worker checks. Uses the same runtime as the real recognizer."""
import io
import unittest
from unittest.mock import patch
import numpy as np
import stop_score as worker
import overlap_stop as review


def replay(votes, samples):
    with patch.object(worker, 'score', return_value=0), patch.object(
            worker, 'mixed_prefix', side_effect=votes) as classify:
        hits=list(worker.detect(io.BytesIO(samples.astype('<i2').tobytes())))
        return hits,[c.args[1] for c in classify.call_args_list]


class PrefixTest(unittest.TestCase):
    def test_models_run_once_per_prefix_without_cross_window_reuse(self):
        audio=np.zeros(12800,dtype='float32')
        with patch.object(worker,'probability',return_value=.99) as evaluate:
            for turn in range(2):
                votes=worker.mixed_prefix(audio,560)
                self.assertTrue(votes & worker.DENSE_CONSENSUS)
                for net in (worker.guard,worker.paired,worker.words,worker.residual,
                            worker.affirmative,worker.mixed,worker.streaming):
                    self.assertEqual(sum(c.args[0] is net for c in evaluate.call_args_list),turn+1)

    def test_dense_vote_requires_both_windows_and_all_six_confirmations(self):
        flag=worker.DENSE_CONSENSUS
        audio=np.full(16000,2400)
        self.assertEqual(replay([flag,flag,0,0,0],audio)[0],[560])
        self.assertEqual(replay([flag,2,0,0,0],audio)[0],[])
        self.assertEqual(replay([2,flag,0,0,0],audio)[0],[])
        for missing in [None,worker.words,worker.paired,worker.residual,worker.affirmative,
                        worker.streaming,worker.mixed]:
            def vote(model,_):
                if model is worker.guard:return .3
                return .5 if model is missing else .99
            with patch.object(worker,'probability',side_effect=vote):
                for age in (480,560,640,720,800):
                    mask=worker.mixed_prefix(np.zeros(12800),age)
                    ok=(age==480 and missing in (None,worker.streaming,worker.mixed)
                        or age==560 and missing is None)
                    self.assertEqual(bool(mask & flag),ok,(age,missing))

    def test_dense_vote_cannot_bypass_competing_word(self):
        flag=worker.DENSE_CONSENSUS
        with patch.object(worker,'reject_competitor',return_value=True) as veto:
            self.assertEqual(replay([flag,flag,0,0,0],np.full(16000,2400))[0],[])
            self.assertEqual(veto.call_args.args[1],560)

    def test_subframe_ending_rechecks_the_same_onset_and_keeps_competitor_veto(self):
        audio=np.r_[np.zeros(64),np.linspace(.1,.2,12736)].astype('float32')
        original=audio.copy()
        for veto in (False,True):
            with patch.object(worker,'ending_overlap',return_value=True) as check,patch.object(
                    worker,'reject_competitor',return_value=veto) as reject:
                self.assertEqual(worker.subframe_ending(audio),not veto)
                aligned=check.call_args.args[0]
                np.testing.assert_array_equal(aligned[:-64],original[64:])
                self.assertFalse(aligned[-64:].any())
                self.assertIs(reject.call_args.args[0],aligned)
                self.assertEqual(reject.call_args.args[1],800)
                np.testing.assert_array_equal(audio,original)

    def test_stream_rechecks_only_a_failed_ending_at_the_original_clock(self):
        pcm=np.r_[np.zeros(64),np.full(15000,3000)].astype('<i2').tobytes()
        for veto in (False,True):
            with patch.object(worker,'score',return_value=0),patch.object(
                    worker,'mixed_prefix',return_value=0),patch.object(
                    worker,'early_overlap',return_value=False),patch.object(
                    worker,'ending_overlap',side_effect=[False,True]) as end,patch.object(
                    worker,'reject_competitor',side_effect=[False,veto]) as reject:
                self.assertEqual(list(worker.detect(io.BytesIO(pcm))),[] if veto else [800])
                self.assertEqual(end.call_count,2)
                self.assertEqual(reject.call_count,2)

    def test_subframe_ending_never_searches_later_syllables(self):
        with patch.object(worker,'ending_overlap',return_value=True) as check:
            for pos in (0,160,500):
                audio=np.zeros(12800,dtype='float32')
                audio[pos:]=.2
                self.assertFalse(worker.subframe_ending(audio))
            check.assert_not_called()

    def test_overlapping_stop_needs_every_vote_on_aligned_audio(self):
        buf=np.linspace(-.2,.2,12800,dtype='float32')
        for fn,limits,ends in [
                (worker.early_overlap,[.90]*7,(400,320)),
                (worker.ending_overlap,[.90,.90,.80,.90],(800,720))]:
            for i,limit in enumerate(limits):
                scores=[1.]*len(limits)
                scores[i]=limit
                with self.subTest(fn=fn.__name__,i=i),patch.object(worker,'probability',side_effect=scores):
                    self.assertFalse(fn(buf))
            crops=[]
            with patch.object(worker,'probability',return_value=.99),patch.object(
                    worker,'features',side_effect=lambda x:crops.append(x[0].copy())):
                self.assertTrue(fn(buf))
            self.assertEqual(len(crops),2)
            for crop,end in zip(crops,ends):
                np.testing.assert_array_equal(crop[:end*16],buf[-ends[0]*16:][:end*16])
                self.assertFalse(crop[end*16:].any())

    def test_early_and_completed_turn_checks_fire_once_and_obey_veto(self):
        audio=io.BytesIO(np.full(16000,2400,dtype='<i2').tobytes())
        for early,expected in [(True,400),(False,800)]:
            for veto in (False,True):
                audio.seek(0)
                with patch.object(worker,'early_overlap',return_value=early),patch.object(
                        worker,'ending_overlap',return_value=not early),patch.object(
                        worker,'mixed_prefix',return_value=0),patch.object(worker,'score',return_value=0),patch.object(
                        worker,'reject_competitor',return_value=veto):
                    self.assertEqual(list(worker.detect(audio)),[] if veto else [expected])

    def test_resume_guard_uses_two_crops_from_the_same_onset(self):
        buf=np.linspace(-.2,.2,12800,dtype='float32')
        crops=[]
        with patch.object(worker,'probability',return_value=.99),patch.object(
                worker,'features',side_effect=lambda x:crops.append(x[0].copy())):
            self.assertTrue(worker.uncertain_overlap(buf))
        self.assertEqual(len(crops),2)
        for crop,end in zip(crops,(480,560)):
            np.testing.assert_array_equal(crop[:end*16],buf[-560*16:][:end*16])
            self.assertFalse(crop[end*16:].any())

    def test_short_word_needs_quiet_and_all_five_votes(self):
        samples=np.zeros(12800,dtype='float32')
        samples[-7700:-4000]=.2
        for i in range(5):
            votes=[1.]*5
            votes[i]=.5
            with patch.object(worker,'probability',side_effect=votes):
                self.assertFalse(worker.finished_stop(samples))
        with patch.object(worker,'probability',return_value=1.):
            self.assertTrue(worker.finished_stop(samples))
            for i in range(4):
                noisy=samples.copy()
                noisy[11520+i*320:11520+(i+1)*320]=.1
                self.assertFalse(worker.finished_stop(noisy))
            self.assertFalse(worker.finished_stop(np.zeros_like(samples)))

    def test_short_word_keeps_the_first_partial_frame_and_obeys_veto(self):
        samples=np.zeros(12800,dtype='float32')
        samples[-7720:-4000]=.25
        with patch.object(worker,'probability',return_value=1.),patch.object(
                worker,'features',wraps=worker.features) as extract:
            self.assertTrue(worker.finished_stop(samples))
            window=extract.call_args.args[0][0]
            self.assertTrue(np.all(window[:3720]==.25))
            self.assertFalse(window[3720:].any())
        for veto in (True,False):
            audio=np.r_[np.full(4800,3000),np.zeros(6000)].astype('<i2')
            with patch.object(worker,'score',return_value=0),patch.object(
                    worker,'mixed_prefix',return_value=0),patch.object(
                    worker,'finished_stop',return_value=True) as short,patch.object(
                    worker,'reject_competitor',return_value=veto):
                hits=list(worker.detect(io.BytesIO(audio.tobytes())))
            self.assertEqual(hits,[] if veto else [480])
            short.assert_called_once()

    @patch.object(worker,'reject_competitor',lambda *_:False)
    def test_new_turn_after_silence_rearms_and_discards_previous_audio(self):
        audio=np.r_[np.full(1600,3200),np.zeros(5600),np.full(1600,6400)]
        windows=[]
        def vote(buf):
            windows.append(buf.copy())
            return 1.
        with patch.object(worker,'score',side_effect=vote):
            hits=list(worker.detect(io.BytesIO(audio.astype('<i2').tobytes())))
        self.assertEqual(hits,[30,480])
        self.assertEqual(np.count_nonzero(windows[3][:-160]),0)

    @patch.object(worker,'reject_competitor',lambda *_:False)
    def test_preserve_subthreshold_leading_samples_of_new_word(self):
        audio=np.r_[np.full(1600,3200),np.zeros(5440),np.full(160,200),np.full(1600,6400)]
        windows=[]
        def vote(buf):
            windows.append(buf.copy())
            return 1.
        with patch.object(worker,'score',side_effect=vote):
            list(worker.detect(io.BytesIO(audio.astype('<i2').tobytes())))
        self.assertTrue(np.all(windows[3][-320:-160]==200/32768))
        self.assertFalse(windows[3][:-320].any())

    @patch.object(worker,'reject_competitor',lambda *_:False)
    def test_short_gap_and_continuous_speech_keep_duplicate_lock(self):
        for gap in (0,1600,4640):
            audio=np.r_[np.full(1600,3200),np.zeros(gap),np.full(6400,6400)]
            with patch.object(worker,'score',return_value=1.):
                hits=list(worker.detect(io.BytesIO(audio.astype('<i2').tobytes())))
            self.assertEqual(hits,[30])

    def test_short_rolling_candidate_needs_some_word_support(self):
        buf=np.zeros(12800,dtype='float32')
        for net in (None,worker.model,worker.words,worker.residual):
            with patch.object(worker,'probability',side_effect=lambda m,x:.95 if m is net else .10):
                self.assertEqual(worker.reject_competitor(buf,340,None),net is None)
                self.assertFalse(worker.reject_competitor(buf,400,None))

    def test_rolling_alternative_must_repeat_and_have_weak_stop_evidence(self):
        buf=np.linspace(-.2,.2,12800,dtype='float32')
        for earlier,residual,expected in [(4,.2,True),(6,.2,False),(None,.2,False),(4,.6,False)]:
            def identify(x,threshold=.80):
                if not x[0,-321]:return None
                return 4 if x[0,-1] else earlier
            with patch.object(worker,'features',side_effect=lambda x:x),patch.object(
                    worker,'competing_word',side_effect=identify),patch.object(worker,'probability',return_value=residual):
                self.assertEqual(worker.reject_competitor(buf,720,None),expected)

    def test_competitor_needs_one_specific_word_and_excludes_yes_and_stop(self):
        with patch.object(worker,'words') as net:
            for label in range(8):
                logits=np.zeros((1,8))
                logits[0,label]=8
                net.run.return_value=[logits]
                self.assertEqual(worker.competing_word(None),label if label>=2 else None)
            net.run.return_value=[np.array([[0.,0.,8.,8.,0.,0.,0.,0.]])]
            self.assertIsNone(worker.competing_word(None))

    def test_rival_cannot_veto_corroborated_stop_or_a_changed_word(self):
        buf=np.linspace(-.2,.2,12800,dtype='float32')
        prior=buf[::-1].copy()
        for age,word,residual,expected in [
                (470,[],.1,False),(480,[4],.1,True),(800,[4,None],.99,False),
                (810,[4,4],.2,True),(810,[4,6],.2,False),(810,[4,None],.2,False),
                (1600,[],.2,False)]:
            with self.subTest(age=age,word=word),patch.object(
                    worker,'competing_word',side_effect=word),patch.object(
                    worker,'probability',return_value=residual):
                self.assertEqual(worker.reject_competitor(buf,age,prior),expected)
        self.assertFalse(worker.reject_competitor(buf,810,None))

    def test_repeated_alternative_needs_matching_prefixes_and_weak_stop_support(self):
        buf=np.linspace(-.2,.2,12800,dtype='float32')
        for residual,streaming,prior,expected in [
                (.99,.3,4,True),(.99,.3,7,False),(.99,.9,4,False),
                (.91,.9,4,True),(.91,.9,None,False)]:
            def word(x,threshold=.80):
                if threshold==.80:return None
                return 4 if x[0,500*16] else prior
            with self.subTest(residual=residual,streaming=streaming,prior=prior),patch.object(
                    worker,'competing_word',side_effect=word),patch.object(
                    worker,'features',side_effect=lambda x:x),patch.object(
                    worker,'probability',side_effect=lambda m,x:residual if m is worker.residual else streaming):
                self.assertEqual(worker.reject_competitor(buf,560,None),expected)

    def test_late_word_needs_consistent_high_confidence_even_at_the_tail(self):
        buf=np.linspace(-.2,.2,12800,dtype='float32')
        for current,prior,expected in [(4,4,True),(4,5,False),(None,4,False),(4,None,False)]:
            def label(x,threshold=.80):
                if threshold!=.90:return 4
                return current if x[0,680*16] else prior
            with patch.object(worker,'features',side_effect=lambda x:x),patch.object(
                    worker,'competing_word',side_effect=label),patch.object(
                    worker,'probability',return_value=.99):
                self.assertEqual(worker.reject_competitor(buf,720,None),expected)

    def test_frozen_alternative_requires_fresh_confirmation(self):
        buf=np.linspace(-.2,.2,12800,dtype='float32')
        for fresh in (4,5,None):
            with patch.object(worker,'probability',return_value=.99),patch.object(
                    worker,'competing_word',side_effect=[4,4,4,fresh]):
                self.assertEqual(worker.reject_competitor(buf,890,buf.copy()),fresh==4)

    def test_veto_does_not_lock_out_the_next_confirmation(self):
        with patch.object(worker,'reject_competitor',side_effect=[True,False]):
            self.assertEqual(replay([1,1,1],np.full(16000,2400))[0],[640])

    def test_veto_rechecks_the_current_onset_only(self):
        buf=np.linspace(-.2,.2,12800,dtype='float32')
        with patch.object(worker,'features') as transform,patch.object(
                worker,'competing_word',return_value=None):
            self.assertFalse(worker.reject_competitor(buf,560,None))
            window,live=[c.args[0][0] for c in transform.call_args_list]
            self.assertFalse(live[:-8960].any())
            np.testing.assert_array_equal(live[-8960:],buf[-8960:])
            np.testing.assert_array_equal(window[:8960],buf[-8960:])
            self.assertFalse(window[8960:].any())

    def test_bundled_models_run_on_cpu(self):
        samples=np.zeros(12800,dtype='float32')
        x=worker.features(samples[None])
        self.assertEqual(worker.words.run(None,{'features':x})[0].shape,(1,8))
        for name in ('model','context','causal','mixed','streaming','guard','paired','double','affirmative','residual'):
            with self.subTest(name=name):
                model=getattr(worker,name,None) or getattr(review,name)
                self.assertTrue(0 <= worker.probability(model,x) <= 1)
        self.assertLessEqual(worker.score(samples),.90)
        self.assertFalse(worker.mixed_prefix(samples,640))

    def test_competing_word_veto_only_applies_to_fallback(self):
        audio=np.zeros(12800,dtype='float32')
        for votes,expected in [
            ([.8,.97],True),                         # ordinary command
            ([.8,.5,.99,.99,.04,.07],False),        # both reject
            ([.8,.5,.99,.99,.04,.8],True),          # one rejects
            ([.8,.5,.99,.99,.7],True)]:
            with self.subTest(votes=votes),patch.object(worker,'probability',side_effect=votes):
                self.assertEqual(worker.score(audio)>.90,expected)

    def test_repeated_left_crops_must_cover_distinct_endpoints(self):
        audio=np.zeros(12800,dtype='float32')
        windows=np.zeros((4,len(audio)),dtype='float32')
        for ends,accepted in [([8000]*4,False),([8000]*3+[8640],True)]:
            with self.subTest(ends=ends),patch.object(review,'affirmative_kind',return_value=None), patch.object(
                    review,'inspect_turn',return_value=(windows,np.array(ends))),patch.object(
                    review,'logits',return_value=np.ones(4)):
                self.assertEqual(review.overlap_stop('Yes.',audio),accepted)

    def test_alternating_paths_cannot_confirm_one_another(self):
        audio=np.full(16000,2400)
        self.assertEqual(replay([2,4,2,4,2],audio)[0],[])
        self.assertEqual(replay([2,6,0,0,0],audio)[0],[560])

    def test_word_vote_requires_two_consecutive_agreements(self):
        audio=np.full(16000,2400)
        for votes,expected in [([0,32,32,0,0],[640]),([0,32,0,32,0],[]),([0,32,2,4,0],[])]:
            self.assertEqual(replay(votes,audio)[0],expected)

    def test_word_vote_requires_three_models_above_threshold(self):
        for missing in [None,worker.words,worker.mixed,worker.residual]:
            def vote(net,_):
                if net is missing:return .90
                return .95 if net in (worker.words,worker.mixed,worker.residual) else .6
            with patch.object(worker,'probability',side_effect=vote):
                for age in (480,560,640,720,800):
                    mask=worker.mixed_prefix(np.zeros(12800),age)
                    self.assertEqual(bool(mask & 32),missing is None and age>=560)

    @patch.object(worker,'word_supported',lambda _:False)
    def test_prefix_votes_require_independent_support(self):
        for scores,expected in [([.3,.4],0),([.5,.8,.99],2),([.6,.95,.85,.96,.4],4),
                                ([.6,.95,.85,.80],0),([.99]*5,7)]:
            with patch.object(worker,'probability',side_effect=scores):
                self.assertEqual(worker.mixed_prefix(np.zeros(12800),640),expected)

    @patch.object(worker,'word_supported',lambda _:False)
    def test_two_word_rejections_veto_only_the_fallback(self):
        for scores,expected in [([.83,.97,.88,.95,.04,.02],0),
                                ([.83,.97,.88,.95,.04,.25],4),
                                ([.99,.99,.99,.99,.04,.02],3)]:
            with patch.object(worker,'probability',side_effect=scores):
                self.assertEqual(worker.mixed_prefix(np.zeros(12800),720),expected)

    def test_early_resume_requires_quiet_and_consensus(self):
        signal=np.full(10240,.1,dtype='float32')
        signal[-1920:]=0
        def vote(yes):
            return [np.log(np.array([[(1-yes)/2,(1-yes)/2,yes]]))]
        with patch.object(review,'guard') as g,patch.object(review,'paired') as p,patch.object(
                review,'affirmative') as a,patch.object(review,'residual') as r:
            g.run.return_value=p.run.return_value=vote(.92)
            a.run.return_value=r.run.return_value=vote(.60)
            self.assertTrue(review.isolated_ack(signal))
            self.assertFalse(review.isolated_ack(signal[:-1]))
            self.assertFalse(review.isolated_ack(np.pad(signal,(0,2561))))
            signal[-1920:-1600]=.1
            self.assertFalse(review.isolated_ack(signal))
            signal[-1920:]=0
            g.run.return_value=vote(.65)
            self.assertFalse(review.isolated_ack(signal))
            g.run.return_value=vote(.92)
            r.run.return_value=vote(.4)
            self.assertFalse(review.isolated_ack(signal))

    def test_fast_path_needs_three_models_on_each_prefix(self):
        # guard, paired, residual, affirmative, earlier residual/paired/affirmative
        votes=[.3,.9,.99,.95,.99,.8,.8]
        x=np.linspace(-.3,.3,12800,dtype='float32')
        with patch.object(worker,'features',return_value=None) as features,patch.object(
                worker,'probability',side_effect=votes):
            self.assertTrue(worker.mixed_prefix(x,480)&worker.EARLY_CONSENSUS)
            prefix=features.call_args.args[0][0]
            np.testing.assert_array_equal(prefix[:6400],x[-7680:-1280])
            self.assertFalse(prefix[6400:].any())
        for i in range(1,len(votes)):
            partial=votes.copy()
            partial[i]=.5
            with self.subTest(i=i),patch.object(worker,'probability',side_effect=partial):
                self.assertFalse(worker.mixed_prefix(x,480)&worker.EARLY_CONSENSUS)

    @patch.object(worker,'word_supported',lambda _:False)
    def test_late_consensus_needs_a_new_word_at_the_same_onset(self):
        audio=np.linspace(.1,.4,12800,dtype='float32')
        original=audio.copy()
        # guard, paired, residual, mixed, mixed720, paired480, residual480, mixed480
        votes=[.8,.3,.97,.7,.6,.8,.96,.2]
        for missing in (None,0,2,3,4,5,6,7):
            scores=votes.copy()
            if missing is not None:
                scores[missing]=.8 if missing==7 else .5
            crops=[]
            def record(x):
                crops.append(x[0].copy())
            with self.subTest(missing=missing),patch.object(worker,'features',side_effect=record),patch.object(
                    worker,'probability',side_effect=scores):
                result=worker.mixed_prefix(audio,800)
                self.assertEqual(bool(result & worker.LATE_CONSENSUS),missing is None)
                if missing is None:
                    self.assertEqual(len(crops),3)
                    for crop,ms in zip(crops,(800,720,480)):
                        np.testing.assert_array_equal(crop[:ms*16],original[:ms*16])
                        self.assertFalse(crop[ms*16:].any())
        np.testing.assert_array_equal(audio,original)

    def test_late_quorum_cannot_vote_early_or_across_an_onset_reset(self):
        late=worker.LATE_CONSENSUS
        audio=np.full(16000,2400)
        self.assertEqual(replay([0,0,0,0,late],audio)[0],[800])
        self.assertEqual(replay([0,0,late,late,0],audio)[0],[])
        split=np.concatenate([audio[:7680],np.zeros(6400),audio[:7680]])
        self.assertEqual(replay([late]*8,split)[0],[])

    def test_early_quorum_only_applies_at_480_ms(self):
        fast=worker.EARLY_CONSENSUS
        self.assertEqual(replay([fast],np.full(16000,2400))[0],[480])
        self.assertEqual(replay([0,fast,0,0,0],np.full(16000,2400))[0],[])

    def test_resume_veto_requires_both_prefixes_and_independent_evidence(self):
        audio=np.zeros(12800,dtype='float32')
        for votes,expected in [
            ([.59],False),
            ([.81,.8,.60],False),
            ([.8,.4,.3,.85,.45,.45],False),
            ([.8,.4,.3,.85,.7],True),
            ([.9,.3,.7,.9],True)]:
            with self.subTest(votes=votes),patch.object(worker,'probability',side_effect=votes):
                self.assertEqual(worker.uncertain_overlap(audio),expected)

    def test_weak_lead_rechecks_only_sustained_rising_audio(self):
        audio=np.zeros(12800,dtype='float32')
        audio[320:2560]=.003
        audio[2560:3840]=.007
        audio[3840:]=.12
        crops=[]
        with patch.object(worker,'probability',return_value=.1),patch.object(
                worker,'features',side_effect=lambda x:crops.append(x[0].copy())):
            self.assertTrue(worker.weak_lead(audio))
        self.assertEqual(len(crops),2)
        for crop,end in zip(crops,(7680,8960)):
            np.testing.assert_array_equal(crop[:end],audio[320:320+end])
            self.assertFalse(crop[end:].any())
        for i in range(4):
            votes=[.1]*4
            votes[i]=.8
            with patch.object(worker,'probability',side_effect=votes):
                self.assertFalse(worker.weak_lead(audio))
        for lead in (np.zeros(3840),np.full(3840,.006),np.full(3840,.05),
                     np.repeat([0.,.005],1920)):
            audio[:3840]=lead
            self.assertFalse(worker.weak_lead(audio))

    def test_weak_lead_does_not_override_edge_or_keyword(self):
        samples=np.full(16000,2000,dtype='<i2').tobytes()
        for edge,stop in [(True,False),(False,True),(False,False)]:
            warnings=[]
            with patch.object(worker,'weak_lead',return_value=True),patch.object(
                    worker,'uncertain_overlap',return_value=True),patch.object(
                    worker,'interrupted_ack',return_value=edge),patch.object(
                    worker,'score',return_value=0),patch.object(worker,'early_overlap',return_value=stop),patch.object(
                    worker,'mixed_prefix',return_value=0),patch.object(worker,'ending_overlap',return_value=False):
                hits=list(worker.detect(io.BytesIO(samples),lambda a,b:warnings.append((a,b))))
                self.assertEqual(hits,[400] if stop else [])
                self.assertEqual(warnings,[(0,560)] if edge else [])

    def test_level_edge_requires_continuing_audio_and_two_mixture_checks(self):
        # Place the change between frame boundaries, with a quiet continuing tail.
        clip=np.zeros(8960,dtype='float32')
        clip[1000:3643]=.4
        clip[3643:]=.032
        for gain in (.25,.5,1.,2.):
            with patch.object(worker,'probability',side_effect=[.7,.8]):
                self.assertTrue(worker.interrupted_ack(clip*gain))
        for votes in ([.3],[.8,1/3]):
            with patch.object(worker,'probability',side_effect=votes):
                self.assertFalse(worker.interrupted_ack(clip))
        with patch.object(worker,'probability',return_value=1.) as vote:
            for tail in (0.,.012,.08):
                clip[3643:]=tail
                self.assertFalse(worker.interrupted_ack(clip))
            clip[3643:]=.032
            clip[4100:4600]=0
            self.assertFalse(worker.interrupted_ack(clip))
            self.assertFalse(worker.interrupted_ack(np.zeros_like(clip)))
            vote.assert_not_called()

    def test_level_edge_only_inhibits_resume_at_560_ms(self):
        x=np.full(12800,2400,dtype='<i2')
        warnings=[]
        with patch.object(worker,'score',return_value=0),patch.object(
                worker,'mixed_prefix',return_value=0),patch.object(
                worker,'early_overlap',return_value=False),patch.object(
                worker,'ending_overlap',return_value=False),patch.object(
                worker,'uncertain_overlap',return_value=False),patch.object(
                worker,'interrupted_ack',return_value=True) as check:
            self.assertEqual(list(worker.detect(io.BytesIO(x.tobytes()))),[])
            check.assert_not_called()
            self.assertEqual(list(worker.detect(io.BytesIO(x.tobytes()),
                lambda start,end:warnings.append((start,end)))),[])
            self.assertEqual(warnings,[(0,560)])
            check.assert_called_once()

    def test_veto_cannot_issue_a_stop_and_resets_at_a_new_onset(self):
        x=np.full(12800,2000,dtype='<i2')
        pcm=np.concatenate([x,np.zeros(8000,dtype='<i2'),x]).tobytes()
        warnings=[]
        with patch.object(worker,'mixed_prefix',return_value=0),patch.object(
             worker,'score',return_value=0),patch.object(worker,'uncertain_overlap',return_value=True):
            self.assertEqual(list(worker.detect(io.BytesIO(pcm),
                lambda start,end:warnings.append((start,end)))),[])
        self.assertEqual(warnings,[(0,560),(1300,1860)])

    def test_silence_never_probed(self):
        self.assertEqual(replay([],np.zeros(32000)), ([],[]))

    def test_two_consecutive_required(self):
        hits,ages=replay([True,False,True,False,True], np.full(16000,2400))
        self.assertEqual(hits,[])
        self.assertEqual(ages,[480,560,640,720,800])

    def test_one_event_per_prefix(self):
        hits,ages=replay([True,True], np.full(32000,2400))
        self.assertEqual((hits,ages),([560],[480,560]))

    def test_reset_after_silence(self):
        turn=np.full(12800,2400)
        hits,ages=replay([False]*4+[True,True],np.concatenate([turn,np.zeros(8000),turn[:8000]]))
        self.assertEqual((hits,ages),([],[480,560,640,720,800,480]))

    def test_old_audio_excluded_and_future_zero(self):
        rolling=np.arange(12800,dtype='float32')
        with patch.object(worker,'features',return_value=None) as transform, patch.object(
                worker,'probability',side_effect=[.99,.3,.1]):
            self.assertFalse(worker.mixed_prefix(rolling,480))
            x=transform.call_args.args[0][0]
            np.testing.assert_array_equal(x[:7680],rolling[-7680:])
            self.assertFalse(x[7680:].any())


class ReviewTest(unittest.TestCase):
    def test_early_english_hint_requires_new_mixture_at_fixed_position(self):
        audio=np.zeros(14720,dtype='float32')
        for first,second,expected in [(None,'corroborated',True),
                                      ('mixed','corroborated',False),
                                      ('solo','corroborated',False),
                                      (None,'mixed',False),(None,None,False)]:
            with patch.object(review,'affirmative_kind',side_effect=[first,second]) as kind:
                self.assertEqual(review.late_mixture(audio),expected)
                self.assertEqual(len(kind.call_args_list[0].args[0]),12160)
                if first is None:
                    self.assertTrue(kind.call_args.kwargs['review'])
        self.assertFalse(review.late_mixture(audio[:-1]))
        self.assertFalse(review.late_mixture(np.pad(audio,(0,320))))

    def test_english_hint_cannot_start_outside_probe_window(self):
        for n in (0,7679,10241):
            self.assertFalse(review.possible_mixture(np.zeros(n)))

    def test_review_requires_an_affirmative_transcript(self):
        with patch.object(review,'affirmative_kind',return_value='corroborated') as classify:
            for text in ('', 'go', 'yes deploy', 'yesterday', 'no'):
                self.assertFalse(review.overlap_stop(text,np.zeros(12800)))
            classify.assert_not_called()
            self.assertTrue(review.overlap_stop('Yeah.',np.zeros(12800)))

    def test_low_agreement_blocks_crop_voting(self):
        with patch.object(review,'affirmative_kind',return_value='reject'), patch.object(
                review,'inspect_turn') as inspect:
            self.assertFalse(review.overlap_stop('yes',np.zeros(12800)))
            inspect.assert_not_called()

    def test_prefix_and_competing_word_votes_are_both_needed(self):
        audio=np.full(12800,.2,dtype='float32')
        with patch.object(review,'affirmative') as classifier:
            classifier.run.return_value=[np.array([[0.,9.,0.]])]
            for votes,expected in [([.99,.1],'mixed'),([.99,.95,.1],'mixed'),
                                   ([.99,.95,.95,.1],'mixed'),([.99]*4,'corroborated')]:
                with patch.object(review,'logits',side_effect=[[v] for v in votes]):
                    self.assertEqual(review.affirmative_kind(audio,review=True),expected)
            self.assertEqual(review.affirmative_kind(audio[:10240],review=True),'mixed')


if __name__=='__main__':
    unittest.main()
