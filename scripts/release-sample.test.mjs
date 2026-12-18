import {readFileSync, existsSync} from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {makeRoom} from '../src/forge-app/src/live/room.js';
import {relayReview} from '../src/forge-app/src/relayService.js';
import {badIssue} from '../src/forge-app/tests/fixtures.js';

test('downloadable sample reviews only the corrected proposal and cannot replay commands',async()=>{
  const published=new URL('../demo/release-decision.jsonl',import.meta.url);
  const source=new URL('../public-kit/demo/release-decision.jsonl',import.meta.url);
  const fixture=readFileSync(existsSync(published)?published:source,'utf8');
  const calls=[],issue=badIssue();
  let state;
  const room=makeRoom((name,args)=>{
    calls.push(name);
    assert.equal(name,'reviewRelay');
    return relayReview({getIssueRaw:async()=>issue},issue.key,args);
  },s=>state=s,()=>{});
  room.importEvents(fixture);
  assert.deepEqual(state.turns.map(t=>t.kind),['control','ack','question','correction','statement']);
  assert.equal(state.turns.at(-1).replacedBy,2);
  assert.deepEqual(state.turns.filter(t=>t.invalidates&&!t.replacedBy).map(t=>t.index),[2]);
  assert.deepEqual(calls,[]);
  await room.select(2);
  assert.deepEqual(calls,['reviewRelay']);
  const preview=state.checked.review.lines.join(' ');
  assert.match(preview,/Android only at 5%.*Hold iOS.*1%/);
  assert.doesNotMatch(preview,/25%/);
});

test('the install guide, walkthrough and both READMEs identify the same production release',()=>{
  const root=new URL('../',import.meta.url);
  const top=existsSync(new URL('public-kit/demo/release-decision.jsonl',root))?'public-kit/README.md':'README.md';
  const docs=['src/forge-app/INSTALL.md','src/forge-app/RELAY-TEST.md','src/forge-app/README.md',top];
  const versions=docs.map(path=>{
    const text=readFileSync(new URL(path,root),'utf8');
    const version=/Production (\d+\.\d+\.\d+)/.exec(text);
    assert.ok(version,'Missing production release in '+path);
    return version[1];
  });
  for(const [i,version] of versions.entries())assert.equal(version,versions[0],docs[i]);
});
