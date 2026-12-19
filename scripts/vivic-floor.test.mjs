import {test} from 'node:test';
import assert from 'node:assert/strict';
import {likelyReply,shouldRevise,delayedAck,overlapControl,stopEvidence,keywordStart,guardedAck,manualRecovery} from './vivic-floor.mjs';

test('readback templates do not become corrections, but explicit takeovers still win',()=>{
  assert.ok(likelyReply('This issue is assigned to an application account. Assign a person and review the new version before handing off.','owner'));
  assert.ok(likelyReply('There are open blocking links. Check the issue and its status on screen.','blockers'));
  for(const t of ['Blocked by MOBL-70 · Testing','No open blocking links visible. Release approval is still unconfirmed.'])
    assert.ok(likelyReply(t,'blockers'));
  for(const t of ['MOBL-71 is unassigned.','MOBL-73 is assigned to an application account, Context Card for Jira.'])
    assert.ok(likelyReply(t,'owner'));
  for(const t of ['Wait, Android only at 5%.','Blocked by MOBL-70, but change to 12%.','Blocked by what?','Who owns it?'])
    assert.equal(likelyReply(t,'blockers'),false);
  assert.equal(shouldRevise('I study computer science in Shanghai.','statement'),false);
  assert.equal(shouldRevise('Android only at 5%.','statement'),true);
  assert.equal(shouldRevise('Actually, wait.','correction'),true);
});

test('delayed acknowledgments need speech within their own span and cannot authorize a command',()=>{
  const u={definite:true,text:'Yes.',startMs:200,endMs:730};
  assert.ok(delayedAck(u,3000,[340,350]));
  assert.ok(delayedAck({...u,endMs:940},2100,[340]));
  assert.equal(delayedAck(u,1000,[340]),false);
  for(const times of [[],[240],[740],[180,810]])assert.equal(delayedAck(u,3000,times),false);
  for(const text of ['Stop','Yes, send it','Okay?','You','Yes, stop.','Yes, change to 5%'])
    assert.equal(delayedAck({...u,text},3000,[340]),false);
  assert.equal(delayedAck({...u,definite:false},3000,[340]),false);
});

test('an overlapping stop needs an in-span keyword and never replaces business speech',()=>{
  assert.equal(overlapControl('Tom, yes.','statement',200,1260,[1040]),true);
  assert.equal(overlapControl('Yes.','ack',200,1260,[1040]),true);
  for(const hits of [[],[120],[1400],[200,1261]])
    assert.equal(overlapControl('Yes.','ack',200,1260,hits),false);
  for(const text of ['Release, yes','Yes?','Ship, yes.','Android 5%, yes.','Check the rollout.'])
    assert.equal(overlapControl(text,'statement',200,1260,[1040]),false);
  assert.equal(overlapControl('yes','correction',200,1260,[1040]),false);
  assert.equal(overlapControl('yes','ack',200,2500,[1040]),false);
});

test('speech frames bridge detector skew but not a new onset or later input',()=>{
  assert.equal(keywordStart(1300,[960,980,1000,1060,1120,1180,1240,1300,1320]),940);
  assert.equal(keywordStart(1300,[1000,1080,1140,1200,1260,1300]),1060);
  assert.equal(keywordStart(1300,[900,1400]),1300);
  assert.equal(keywordStart(1300,[920,980,1040,1400]),900);
  assert.equal(keywordStart(1300,[920,980,1040,1260]),1240);
});

test('cross-detector evidence intersects even if the keyword arrives first',()=>{
  for(const reverse of [true,false]){
    const s=stopEvidence();
    const events=[['overlap',1000,400],['keyword',1040,981]];
    if(reverse)events.reverse();
    assert.deepEqual(events.map(row=>s.record(...row)),[true,false]);
    assert.equal(s.record('keyword',1060,1001),true);
    assert.deepEqual(s.hits,[1040,1060]);
  }
});

test('two detectors agree on one stop without hiding the next speaker',()=>{
  const s=stopEvidence();
  assert.equal(s.record('keyword',640),true);
  assert.equal(s.record('overlap',1150,200),false);
  assert.equal(s.record('overlap',1700,1170),true);
  assert.equal(s.record('keyword',1480),false);
  assert.equal(s.record('keyword',1710),true);
  assert.deepEqual(s.hits,[640,1480,1710]);
  assert.equal(s.record('overlap',1800,1900),false);
  for(let i=0;i<100;i++)s.record('keyword',2000+i*1000);
  assert.equal(s.hits.length,32);
});

test('a possible overlap only vetoes acknowledgments in this speech interval',()=>{
  const span={start:5000,end:5560};
  assert.ok(guardedAck(span,4200,5000,5640));
  assert.ok(guardedAck(span,4200,5450,6020));
  for(const args of [[null,4200,5000,5660],[span,5010,5000,5550],
    [span,4200,5800,6000],[span,4200,4300,4800],[span,4200,5300,7000],
    [span,4200,5500,5500],[span,4200,NaN,6000],[{start:5000,end:5400},4200,5000,5560]]){
    assert.equal(guardedAck(...args),false);
  }
});

test('manual continuation covers only the older statement and only once',()=>{
  const row={kind:'statement',text:'An ordinary remark.'};
  const armed=()=>{
    const m=manualRecovery();
    m.audio('audio paused 1500');
    m.audio('audio manual-resume 3000');
    return m;
  };
  const ok=armed();
  assert.equal(ok.covers(row,1100,2500,1000),true);
  assert.equal(ok.covers(row,1100,2500,1000),false);
  for(const [a,b,q] of [[900,2500,1000],[1200,1499,1000],[1100,3001,1000],
      [1500,1500,1000],[NaN,2200,1000],[2000,2100,1800]]){
    assert.equal(armed().covers(row,a,b,q),false);
  }
  for(const phase of ['cancelled','ended','failed','playing','paused','held']){
    const m=armed();
    m.audio('audio '+phase+' 3100');
    assert.equal(m.covers(row,1100,2500,1000),false);
  }
  for(const kind of ['control','question','correction','ack']){
    assert.equal(armed().covers({...row,kind},1100,2500,1000),false);
  }
  for(const text of ['Stop.','Wait!','Hold on.','5% only.','Roll back?','Android instead.','Actually, no.']){
    assert.equal(armed().covers({...row,text},1100,2500,1000),false);
  }
  const missing=manualRecovery();
  missing.audio('audio manual-resume 3000');
  assert.equal(missing.covers(row,1100,2500,1000),false);
});

test('a short ambiguous fragment leaves only an existing operator decision open',()=>{
  const check=(text,end=2500,phase='paused')=>{
    const m=manualRecovery();
    m.audio('audio '+phase+' 1500');
    return m.covers({kind:'statement',text},1900,end,1000);
  };
  assert.equal(check('You.'),true);
  assert.equal(check('Maybe'),true);
  assert.equal(check('Maybe',2501),false);
  assert.equal(check('You.',2500,'playing'),false);
  for(const text of ['You go.','Stop','Pause','No!','Abort','You?','Android','Release.','Mute']){
    assert.equal(check(text),false,text);
  }
});
