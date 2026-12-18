import unittest
from score_handoff import score


class Trial(unittest.TestCase):
    def setUp(self):
        self.rows = [dict(participant=str(i), role=role, order=str(1+(i+j)%2),
                          case='AB'[(i//2+j)%2], flow=flow, ms=('80000','56000')[j],
                          scope='1', owner='1', stop='1', evidence='1', questions='0',
                          stale='0', harmful='0')
                     for i,role in enumerate(('host','qa','oncall'))
                     for j,flow in enumerate(('jira','relay'))]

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


if __name__ == '__main__':
    unittest.main()
