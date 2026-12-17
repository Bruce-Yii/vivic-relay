import test from 'node:test';
import assert from 'node:assert/strict';
import { makeRoom } from '../src/live/room.js';

function deferred() {
  let resolve, reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function harness() {
  const states = [], interrupts = [], calls = [];
  const invoke = (key, args) => {
    const call = { key, args, ...deferred() };
    calls.push(call);
    return call.promise;
  };
  const room = makeRoom(invoke, state => states.push(state), () => interrupts.push(states.length));
  return { room, states, calls, interrupts, state: () => states.at(-1) };
}

const review = (revision, sourceId = 'APP-1@1') => ({
  ok: true,
  revision,
  sourceId,
  review: { plan: 'server copy', lines: ['server copy'], key: 'APP-1', status: 'In Progress', pending: [] },
});

test('a question arriving during posting waits for fresh evidence before answering', async () => {
  const h=harness();
  h.room.accept('Ship Android to 5%.');
  const read=h.room.select(1);
  h.calls[0].resolve(review('r1'));
  await read;
  const write=h.room.post(h.state().checked);
  h.room.accept('Hey Relay, who owns it?');
  assert.equal(h.state().evidence,null);
  assert.equal(h.state().refreshing,true);
  assert.equal(h.calls.length,2);
  h.calls[1].resolve({ok:true,commentId:'c-2'});
  await write;
  assert.equal(h.calls[2].key,'meetingEvidence');
  h.calls[2].resolve({ok:true,sourceId:'APP-1@2',evidence:{assignee:'Sam'}});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(h.state().evidence.assignee,'Sam');
  assert.equal(h.state().receipt,'c-2');
});

test('late replies for superseded proposals never become the current preview', async () => {
  const h = harness();
  h.room.accept('Release both Android and iOS to 25%.');
  const first = h.room.select(1);
  h.room.accept('Wait, Android only at 5%. Keep iOS on hold.');
  const second = h.room.select(2);
  h.room.accept('Correction: Android at 5%, iOS at 10%.');
  const third = h.room.select(3);

  assert.deepEqual(h.calls.map(call => [call.key, call.args]), [
    ['reviewRelay', { plan: 'Release both Android and iOS to 25%.' }],
    ['reviewRelay', { plan: 'Wait, Android only at 5%. Keep iOS on hold.' }],
    ['reviewRelay', { plan: 'Correction: Android at 5%, iOS at 10%.' }],
  ]);

  h.calls[2].resolve(review('r3'));
  await third;
  assert.equal(h.state().checked?.revision, 'r3');

  h.calls[1].resolve(review('r2'));
  h.calls[0].resolve({ ok: false, message: 'stale failure' });
  await Promise.all([first, second]);

  const state = h.state();
  assert.equal(state.checked?.revision, 'r3');
  assert.equal(state.selected.index, 3);
  assert.equal(state.checking, false);
  assert.equal(state.error, '');
  assert.equal(h.calls.length, 3);
  assert.deepEqual(state.turns.map(turn => [turn.index, turn.replacedBy ?? null]), [[3, null], [2, 3], [1, 2]]);
});

test('a restated plan at a new turn is not satisfied by the reply for its earlier copy', async () => {
  const h = harness();
  h.room.accept('Release Android at 25%.');
  const first = h.room.select(1);
  h.room.accept('Wait, hold Android at 5%.');
  h.room.accept('Actually, release Android at 25%.');
  const current = h.room.select(3);

  h.calls[0].resolve(review('stale'));
  await first;
  assert.equal(h.state().checked, null);
  assert.equal(h.state().checking, true);

  h.calls[1].resolve(review('fresh'));
  await current;
  assert.equal(h.state().checked?.revision, 'fresh');

  assert.equal(h.room.select(1), undefined);
  assert.equal(h.room.select(2), undefined);
  assert.equal(h.calls.length, 2);
});

test('a late review reply cannot repopulate a cleared room', async () => {
  const h = harness();
  h.room.accept('Release Android at 25%.');
  const pending = h.room.select(1);
  h.room.reset();
  h.calls[0].resolve(review('r1'));
  await pending;
  assert.deepEqual(h.state().turns, []);
  assert.equal(h.state().checked, null);
  assert.equal(h.state().selected, null);
  assert.equal(h.state().checking, false);
});

test('a question supersedes a pending review and its late reply cannot create a preview', async () => {
  const h = harness();
  h.room.accept('Release Android at 25%.');
  const stale = h.room.select(1);
  const read = h.room.accept('Relay, what is blocking us?');
  assert.deepEqual(h.calls.map(call => call.key), ['reviewRelay', 'meetingEvidence']);

  h.calls[1].resolve({ ok: true, sourceId: 'APP-1@2', evidence: { key: 'APP-1', status: 'In Progress' } });
  await read;
  h.calls[0].resolve(review('stale', 'APP-1@1'));
  await stale;

  const state = h.state();
  assert.equal(state.checked, null);
  assert.equal(state.sourceId, 'APP-1@2');
  assert.equal(state.evidence.status, 'In Progress');
  assert.equal(state.query.topic, 'blockers');
});

test('an older evidence reply cannot overwrite the evidence of a newer question', async () => {
  const h = harness();
  const older = h.room.accept('Relay, what is blocking us?');
  const newer = h.room.accept('Relay, who owns it?');
  assert.equal(h.calls.length, 2);

  h.calls[1].resolve({ ok: true, sourceId: 'APP-1@9', evidence: { key: 'APP-1', status: 'Done' } });
  await newer;
  h.calls[0].resolve({ ok: true, sourceId: 'APP-1@1', evidence: { key: 'APP-1', status: 'To Do' } });
  await older;

  const state = h.state();
  assert.equal(state.sourceId, 'APP-1@9');
  assert.equal(state.evidence.status, 'Done');
  assert.equal(state.query.topic, 'owner');
  assert.equal(state.refreshing, false);
});

test('only the preview of the current proposal can be written', async () => {
  const h = harness();
  h.room.accept('Release Android at 25%.');
  const first = h.room.select(1);
  h.calls[0].resolve(review('r1'));
  await first;
  const stale = h.state().checked;

  h.room.accept('Wait, Android at 5%.');
  const second = h.room.select(2);
  h.calls[1].resolve(review('r2'));
  await second;
  const current = h.state().checked;

  await h.room.post(stale);
  assert.equal(h.calls.filter(call => call.key === 'postRelay').length, 0);

  const writing = h.room.post(current);
  h.calls[2].resolve({ ok: true, commentId: 'c-1' });
  await writing;

  assert.deepEqual(h.calls.filter(call => call.key === 'postRelay').map(call => call.args),
    [{ plan: 'Wait, Android at 5%.', revision: 'r2' }]);
  assert.equal(h.state().receipt, 'c-1');
  assert.equal(h.state().posting, false);
});

test('a correction spoken during the write window stays in the transcript', async () => {
  const states = [], writes = [];
  let release;
  const submitted = new Promise(resolve => { release = resolve; });
  const invoke = async (key, args) => {
    if (key === 'reviewRelay') return review('r1');
    if (key === 'postRelay') { writes.push(args); return submitted; }
    throw new Error('unexpected call ' + key);
  };
  const room = makeRoom(invoke, state => states.push(state), () => {});
  const state = () => states.at(-1);

  room.accept('Release both Android and iOS to 25%.');
  await room.select(1);
  const writing = room.post(state().checked);
  room.accept('Wait, Android only at 5%. Keep iOS on hold.');
  release({ ok: true, commentId: 'c-1' });
  await writing;

  assert.deepEqual(writes, [{ plan: 'Release both Android and iOS to 25%.', revision: 'r1' }]);
  assert.ok(state().turns.some(turn => turn.text === 'Wait, Android only at 5%. Keep iOS on hold.'),
    'the correction spoken while the write was in flight was dropped from the transcript');
  assert.equal(state().receipt,'c-1');
  assert.match(state().notice,/recorded turn 1 before the change/);
  await room.select(1);
  assert.equal(state().checked,null);
  await room.select(2);
  assert.equal(state().selected.index,2);
  assert.equal(writes.length,1);
});
