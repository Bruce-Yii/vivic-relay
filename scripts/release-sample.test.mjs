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

test('the walkthrough and offline start page name the same five-turn sample',()=>{
  const root=new URL('../',import.meta.url);
  const kit=existsSync(new URL('public-kit/demo/release-decision.jsonl',root))?'public-kit/':'';
  const guide=readFileSync(new URL('src/forge-app/RELAY-TEST.md',root),'utf8');
  const start=readFileSync(new URL(kit+'demo/START-HERE.html',root),'utf8');
  const sample=readFileSync(new URL(kit+'demo/release-decision.jsonl',root),'utf8');
  assert.equal(sample.trim().split(/\r?\n/).length,5);
  for(const doc of [guide,start]){
    assert.match(doc,/release-decision\.jsonl/);
    assert.match(doc,/Import pasted turns/);
    assert.doesNotMatch(doc,/David-hey\.jsonl/);
  }
});

test('pasted turns override an earlier file read and require explicit review',async()=>{
  const {bindTranscript}=await import('../src/forge-app/src/live/app.js');
  const elements={},$=id=>elements[id]??={value:''};
  const source=existsSync(new URL('../demo/release-decision.jsonl',import.meta.url))?'../demo/':'../public-kit/demo/';
  const sample=readFileSync(new URL(source+'release-decision.jsonl',import.meta.url),'utf8');
  let state,available=true;
  const calls=[];
  const room=makeRoom(name=>calls.push(name),s=>state=s,()=>{});
  const input=bindTranscript($,room.importEvents,()=>available,()=>{});
  const delayed=Promise.withResolvers();
  $('events').files=[{text:()=>delayed.promise,size:300}];
  const loading=$('events').onchange();
  $('excerpt').value=sample;
  $('excerpt').oninput();
  assert.equal($('events').disabled,true);
  $('loadExcerpt').onclick();
  delayed.resolve('broken file');
  await loading;
  assert.equal(state.turns.length,5);
  assert.deepEqual(state.turns.filter(t=>t.invalidates&&!t.replacedBy).map(t=>t.index),[2]);
  assert.equal($('fileError').textContent,'');
  assert.equal(input.pending(),false);
  assert.deepEqual(calls,[]);
  room.reset();
  $('excerpt').value='{'.repeat(12001);
  $('excerpt').oninput();
  $('loadExcerpt').onclick();
  assert.match($('fileError').textContent,/12,000/);
  assert.equal($('excerpt').value.length,12001);
  input.clear();
  const next=Promise.withResolvers();
  $('events').files=[{text:()=>next.promise,size:300}];
  const reading=$('events').onchange();
  input.clear();
  next.resolve(sample);
  await reading;
  assert.equal(state.turns.length,0);
  available=false;
  $('excerpt').value=sample;
  $('excerpt').oninput();
  $('loadExcerpt').onclick();
  assert.equal(state.turns.length,0);
  assert.equal($('loadExcerpt').disabled,true);
});

test('a pending file blocks acceptance until completion, failure or explicit discard',async()=>{
  const {bindTranscript}=await import('../src/forge-app/src/live/app.js');
  const elements={},$=id=>elements[id]??={value:''};
  const loaded=[],states=[];
  const input=bindTranscript($,text=>loaded.push(text),()=>true,()=>states.push(input.pending()));
  for(const mode of ['discard','failure','success']){
    const delayed=Promise.withResolvers();
    $('events').files=[{text:()=>delayed.promise,size:100}];
    const reading=$('events').onchange();
    assert.equal(input.pending(),true);
    assert.equal(states.at(-1),true);
    assert.equal($('loadExcerpt').disabled,true);
    if(mode==='discard')$('discardExcerpt').onclick();
    if(mode==='failure')delayed.reject(Error('Cannot read file'));
    else delayed.resolve(mode);
    await reading;
    assert.equal(input.pending(),false);
    assert.equal(states.at(-1),false);
  }
  assert.deepEqual(loaded,['success']);
});
