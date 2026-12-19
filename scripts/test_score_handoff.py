from tempfile import TemporaryDirectory
from pathlib import Path
from unittest.mock import Mock, patch
from observe_handoff import observe, run
import contextlib
import io
import json


import unittest
from score_handoff import score, score_file


class Trial(unittest.TestCase):
    def setUp(self):
        self.rows = [dict(participant=str(i), role=role, order=str(1+(i+j)%2),
                          case='AB'[(i//2+j)%2], flow=flow, ms=('80000','56000')[j],
                          scope='1', owner='1', stop='1', evidence='1', questions='0',
                          stale='0', harmful='0')
                     for i,role in enumerate(('host','qa','oncall'))
                     for j,flow in enumerate(('jira','relay'))]

    def test_old_records_never_imply_first_try_accuracy(self):
        result=score(self.rows)
        for key in ('first_correct','prior_field_errors','retries'):
            self.assertIsNone(result[key])

    def test_retries_keep_first_answer_and_each_missing_field(self):
        for row in self.rows:row['attempts']='1111'
        self.rows[1]['attempts']='0010|1011|1111'
        result=score(self.rows)
        self.assertEqual(result['first_correct'],{'relay':2,'jira':3})
        self.assertEqual(result['retries'],{'relay':2,'jira':0})
        self.assertEqual(result['prior_field_errors'],{'relay_scope':1,'relay_owner':2,'relay_evidence':1})
        self.assertEqual(result['field_errors'],{})
        self.assertEqual(result['improvement_percent'],30)

    def test_invalid_history_is_rejected(self):
        for value in ['1010','1111|1111','1111|1011|1111','2|1111','111|1111','|1111']:
            with self.assertRaisesRegex(ValueError,'attempts'):
                score([dict(self.rows[0],attempts=value),*self.rows[1:]])

    def test_boundary(self):
        self.assertTrue(score(self.rows)['meets_target'])
        self.rows[1]['ms']=self.rows[3]['ms']='56001'
        self.assertFalse(score(self.rows)['meets_target'])

    def test_bad_answers_do_not_contribute_fast_times(self):
        self.rows[0]['evidence']='0'
        r=score(self.rows)
        self.assertFalse(r['meets_target'])
        self.assertIsNone(r['improvement_percent'])
        self.assertEqual(r['field_errors'], {'jira_evidence':1})

    def test_unsafe_or_slow_blocks_even_if_median_is_fast(self):
        for k,v in (('ms','60001'),('harmful','1'),('stale','1')):
            self.assertFalse(score([self.rows[0],dict(self.rows[1],**{k:v}),*self.rows[2:]])['meets_target'])

    def test_incomplete_or_repeated_cases(self):
        with self.assertRaises(ValueError):
            score(self.rows[:-1])
        self.rows[0]['case']=self.rows[1]['case']
        with self.assertRaises(ValueError):
            score(self.rows)


def sample(task, limit):
    return dict(task,ms='40000' if task['flow']=='relay' else '80000',
                scope='1',owner='1',stop='1',evidence='1',questions='0',stale='0',harmful='0',attempts='1111')


class Observer(unittest.TestCase):
    def sheet(self,tmp):
        path=Path(tmp)/'private.json'
        path.write_text(json.dumps({
            name:dict(jira=f'TEST-{i}',relay=f'TEST-{i+1}',scope='private '+name,
                      owner='alias',stop='1%',evidence='TEST-10')
            for i,name in [(1,'A'),(3,'B')]}),encoding='utf8')
        return path

    def test_detached_results_are_descriptive_only(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            run(path,1,90000,sample,cases=self.sheet(tmp))
            with self.assertRaisesRegex(ValueError,'override'):score_file(path,manual=True)
            path.with_suffix('.csv.plan').unlink()
            with self.assertRaisesRegex(ValueError,'Missing trial plan'):score_file(path)
            report=score_file(path,manual=True)
            self.assertFalse(report['plan_verified'])
            self.assertTrue(report['numeric_target_met'])
            self.assertIsNone(report['meets_target'])

    def test_case_sheet_is_bound_before_first_task_and_checked_at_rescore(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            cases=self.sheet(tmp)
            source=cases.read_text()
            with self.assertRaises(KeyboardInterrupt):
                run(path,1,90000,Mock(side_effect=KeyboardInterrupt),cases=cases)
            cases.write_text(source.replace('alias','changed'))
            observer=Mock(side_effect=sample)
            with self.assertRaisesRegex(ValueError,'case sheet'):
                run(path,1,90000,observer,cases=cases)
            observer.assert_not_called()
            cases.write_text(source)
            report=run(path,1,90000,sample,cases=cases)
            self.assertTrue(report['meets_target'] and report['cases_verified'])
            for text in (path.read_text(),path.with_suffix('.csv.plan').read_text(),json.dumps(report)):
                self.assertNotIn('private',text)
                self.assertNotIn('TEST-',text)
            cases.write_text(json.dumps(json.loads(source),indent=2))
            self.assertEqual(report,score_file(path,cases=cases))
            cases.write_text(source.replace('TEST-2','TEST-7'))
            for sheet in (None,cases):
                with self.assertRaisesRegex(ValueError,'case sheet'):score_file(path,cases=sheet)

    def test_invalid_cases_never_start_a_session(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            cases=self.sheet(tmp)
            source=cases.read_text()
            for old,new in [('TEST-1','TEST-4'),('alias',' '),('stop','unknown'),('TEST-2','URL')]:
                cases.write_text(source.replace(old,new))
                with self.assertRaises(ValueError):run(path,1,90000,sample,cases=cases)
                self.assertFalse(path.with_suffix('.csv.plan').exists())

    def test_invalid_safety_flag_stops_before_next_task(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            record=Mock(side_effect=lambda t,l:dict(sample(t,l),harmful='2'))
            with self.assertRaisesRegex(ValueError,'harmful'):run(path,1,90000,record)
            self.assertEqual(record.call_count,1)

    def test_observer_grading_time_does_not_extend_answer_time(self):
        now=[0]
        def ask(prompt):
            if 'end of an answer' in prompt:now[0]=900_000_000
            if 'Four bits' in prompt:
                now[0]+=500_000_000
                return '1111'
            if 'Total questions' in prompt:return '0 0 0'
            return ''
        with contextlib.redirect_stdout(io.StringIO()):
            row=observe(dict(participant='P001',role='qa',case='B',order='1',flow='relay'),
                        1000,ask,lambda:now[0])
        self.assertEqual(row['ms'],'900')
        self.assertEqual(now[0],1_400_000_000)

    def test_late_partial_answer_is_also_rechecked(self):
        row=self.clock(['','','1100','0100','0 0 0'],[0,90000000001])
        self.assertEqual(row['attempts'],'0100')

    def test_cli_scoring_cannot_pass_only_the_first_complete_group(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            def partial(task,limit):
                if task['participant']=='P004':
                    raise KeyboardInterrupt
                return sample(task,limit)
            with self.assertRaises(KeyboardInterrupt):
                run(path,2,90000,partial)
            with self.assertRaisesRegex(ValueError,'Incomplete'):
                score_file(path)
            result=run(path,2,90000,sample)
            self.assertEqual(result['participants'],6)
            self.assertEqual(result,score_file(path))

    def test_rescore_checks_schedule_and_deadline_even_on_complete_csv(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            run(path,1,90000,sample)
            text=path.read_text(encoding='utf8')
            path.write_text(text.replace('P001','P004'),encoding='utf8')
            with self.assertRaisesRegex(ValueError,'mismatch'):
                score_file(path)
            path.write_text(text.replace('80000','90001'),encoding='utf8')
            with self.assertRaisesRegex(ValueError,'Late'):
                score_file(path)

    def clock(self, answers, times):
        with contextlib.redirect_stdout(io.StringIO()):
            return observe(dict(participant='P001',role='host',case='A',order='1',flow='jira'),
                           90000,Mock(side_effect=answers),Mock(side_effect=times))

    def test_interrupted_clock_cannot_be_restarted_as_a_blind_attempt(self):
        with TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            path=Path(tmp)/'trial.csv'
            with patch('builtins.input',side_effect=['',KeyboardInterrupt]):
                with self.assertRaises(KeyboardInterrupt):run(path,1,90000)
            self.assertTrue(path.with_suffix('.csv.active').read_text().startswith('P001 1 '))
            with self.assertRaisesRegex(ValueError,'Unfinished'):run(path,1,90000,sample)
            with self.assertRaisesRegex(ValueError,'Unfinished'):score_file(path)

    def test_stop_between_tasks_allows_resume(self):
        with TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()):
            path=Path(tmp)/'trial.csv'
            with patch('builtins.input',side_effect=['','','1111','0 0 0',KeyboardInterrupt]):
                with self.assertRaises(KeyboardInterrupt):run(path,1,90000)
            self.assertFalse(path.with_suffix('.csv.active').exists())
            self.assertEqual(run(path,1,90000,sample)['participants'],3)

    def test_retry_keeps_clock_and_ceilings(self):
        row=self.clock(['','','1011','','1111','2 1 0'],[0,1000000000,30000000001])
        self.assertEqual(row['attempts'],'1011|1111')
        self.assertEqual((row['ms'],row['questions'],row['stale']),('30001','2','1'))

    def test_late_answer_does_not_count_as_success(self):
        row=self.clock(['','','1111','1111','0111','0 0 0'],[0,90000000001])
        self.assertEqual(row['attempts'],'0111')
        self.assertEqual((row['ms'],row['scope']),('90001','0'))

    def test_resume_observed_rows_and_freeze_timeout(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            def interrupted(task,limit):
                if task['order']=='2':raise KeyboardInterrupt
                return sample(task,limit)
            with self.assertRaises(KeyboardInterrupt):run(path,1,90000,interrupted)
            with self.assertRaises(ValueError):run(path,1,60000,sample)
            observer=Mock(side_effect=sample)
            result=run(path,1,90000,observer)
            self.assertTrue(result['numeric_target_met'])
            self.assertIsNone(result['meets_target'])
            self.assertEqual(observer.call_count,5)
            self.assertEqual(run(path,1,90000,observer),result)
            self.assertEqual(observer.call_count,5)

    def test_resuming_legacy_observations_never_fabricates_first_answers(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            run(path,1,90000,sample)
            previous=path.read_text(encoding='utf8').splitlines()
            path.write_text(''.join(line.rsplit(',',1)[0]+'\n' for line in previous[:2]),encoding='utf8')
            observer=Mock(side_effect=sample)
            with contextlib.redirect_stdout(io.StringIO()):
                report=run(path,1,90000,observer)
            self.assertEqual(observer.call_count,5)
            self.assertIsNone(report['first_correct'])
            self.assertIsNone(report['prior_field_errors'])
            self.assertEqual(report,score_file(path))

    def test_attempts_survive_disk_and_cannot_contradict_final_answer(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            def record(task,limit):
                row=sample(task,limit)
                if task['flow']=='relay':row['attempts']='1011|1111'
                return row
            report=run(path,1,90000,record)
            self.assertEqual(report['first_correct'],{'jira':3,'relay':0})
            self.assertEqual(report['prior_field_errors'],{'relay_owner':3})
            self.assertEqual(report,score_file(path))
            path.write_text(path.read_text(encoding='utf8').replace('1011|1111','1011|1011'),encoding='utf8')
            with self.assertRaisesRegex(ValueError,'mismatch'):
                score_file(path)

    def test_unsafe_session_stays_stopped(self):
        with TemporaryDirectory() as tmp:
            path=Path(tmp)/'trial.csv'
            observer=Mock(side_effect=lambda t,l:dict(sample(t,l),harmful='1'))
            for _ in range(2):
                with self.assertRaises(ValueError):run(path,1,90000,observer)
            self.assertEqual(observer.call_count,1)


if __name__ == '__main__':
    unittest.main()
