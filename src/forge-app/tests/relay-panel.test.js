import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSync } from 'esbuild';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import React from 'react';
import renderer from 'react-test-renderer';
import { relayReview } from '../src/relayService.js';
import { badIssue } from './fixtures.js';

// Render the actual bundled component with React. Forge host elements and the
// bridge are stand-ins; requests cross the real service with an in-memory Jira.
test('Relay edits discard late reviews and double clicking sends only the current plan once', async () => {
  const {act,create} = renderer;
  const code = buildSync({
    entryPoints:[fileURLToPath(new URL('../src/frontend/Relay.jsx',import.meta.url))],
    format:'cjs',bundle:true,platform:'node',write:false,
    external:['react','@forge/bridge','@forge/react'],
  }).outputFiles[0].text;
  const raw = badIssue(), comments = [];
  const client = {
    getIssueRaw:async () => raw,
    addComment:async (_,body) => {comments.push(body);return '20001';},
  };
  const stalled = Promise.withResolvers();
  let checks = 0, withdrawals=0, expired=false;
  const invoke = async (key,payload) => {
    if(key==='readHandoff' && expired)return {ok:false,kind:'recheck',
      retirement:{stale:true,canWithdraw:true,version:'v2',commentId:'112'}};
    if(key==='readHandoff')return {ok:true,canWithdraw:true,version:'v1',commentId:'111',
      plan:'Previous version',evidence:{pending:[]},reason:'Waiting for the assignee.'};
    if(key==='withdrawHandoff'){
      withdrawals++;
      assert.deepEqual(payload,{version:'v1'});
      return {ok:true,withdrawn:true,commentId:'111',version:'v1'};
    }
    if(key==='reviewRelay' && ++checks===1) await stalled.promise;
    return relayReview(client,raw.key,payload,key==='postRelay');
  };
  const module = {exports:{}};
  const requireLocal = createRequire(import.meta.url);
  const host = new Proxy({}, {get:(_,prop) => prop==='__esModule' ? true : String(prop)});
  const load = id => id==='@forge/react' ? host : id==='@forge/bridge' ? {invoke} : requireLocal(id);
  new Function('module','exports','require',code)(module,module.exports,load);
  let ui;
  await act(async()=>{ui=create(React.createElement(module.exports.Relay,{issueKey:raw.key}));});
  const button = prefix => ui.root.find(n=>typeof n.type==='string' &&
    n.type.endsWith('Button') && n.children.join('').startsWith(prefix)).props.onClick;
  const edit = value => act(()=>{ui.root.findByType('Textfield').props.onChange({target:{value}});});
  await act(async()=>button('Check latest handoff')());
  act(()=>button('Withdraw this handoff')());
  act(()=>button('Cancel')());
  assert.equal(withdrawals,0);
  act(()=>button('Withdraw this handoff')());
  const confirmWithdrawal=button('Confirm withdrawal');
  await act(async()=>{await Promise.all([confirmWithdrawal(),confirmWithdrawal()]);});
  assert.equal(withdrawals,1);
  assert.match(JSON.stringify(ui.toJSON()),/Handoff withdrawn/);
  expired=true;
  await act(async()=>button('Check latest handoff')());
  assert.match(JSON.stringify(ui.toJSON()),/Outdated proposal/);
  assert.doesNotMatch(JSON.stringify(ui.toJSON()),/I accept this handoff|Previous version/);
  act(()=>button('Withdraw this handoff')());
  act(()=>button('Cancel')());
  assert.equal(withdrawals,1);
  act(()=>button('Review a meeting')());
  edit('Old plan');
  act(()=>button('Check Jira')());
  act(()=>button('Use meeting notes')());
  const notes = 'Release both.\nWait, Android only at 5%.\nOkay.\nWhich version?';
  act(()=>ui.root.findByType('TextArea').props.onChange({target:{value:notes}}));
  act(()=>button('Find possible decisions')());
  assert.ok(ui.root.findAllByType('Text').some(t => t.children.join('').startsWith('2 possible questions')));
  assert.doesNotMatch(JSON.stringify(ui.toJSON()),/Use statement/);
  act(()=>button('Use correction')());
  assert.equal(ui.root.findByType('Textfield').props.value,'Wait, Android only at 5%.');
  await act(async()=>button('Check Jira')());
  await act(async()=>stalled.resolve());
  const screen = JSON.stringify(ui.toJSON());
  assert.match(screen,/Android only at 5%/);
  assert.doesNotMatch(screen,/Old plan/);
  const post = button('Post proposal');
  await act(async()=>{await Promise.all([post(),post()]);});
  assert.equal(comments.length,1);
  assert.equal(comments[0].content[1].content[0].text,'Wait, Android only at 5%.');
  assert.match(JSON.stringify(ui.toJSON()),/20001/);
  act(()=>ui.unmount());
});
