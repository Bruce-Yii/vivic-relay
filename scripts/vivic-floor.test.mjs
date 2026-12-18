import {test} from 'node:test';
import assert from 'node:assert/strict';
import {likelyReply,shouldRevise,delayedAck} from './vivic-floor.mjs';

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
  assert.equal(delayedAck(u,1000,[340]),false);
  for(const times of [[],[240],[740],[180,810]])assert.equal(delayedAck(u,3000,times),false);
  for(const text of ['Stop','Yes, send it','Okay?','You','Yes, stop.','Yes, change to 5%'])
    assert.equal(delayedAck({...u,text},3000,[340]),false);
  assert.equal(delayedAck({...u,definite:false},3000,[340]),false);
});
