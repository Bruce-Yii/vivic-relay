/**
 * Cross-account acceptance for the Relay handoff, run offline.
 *
 * Entry points are the real exports: relayReview and handoff from
 * src/relayService.js, relayBrief from src/relayBrief.js. Jira and KVS are
 * simulated: every account gets its own client, the way asUser() gives each
 * caller its own permissions, and the store enforces FAIL_IF_EXISTS. No
 * network, no Forge runtime, no state shared between tests.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { relayReview, handoff, withdrawHandoff } from '../src/relayService.js';
import { relayBrief } from '../src/relayBrief.js';
import { adf, badIssue } from './fixtures.js';

const PLAN = 'Android only at 5%, pause at 1% errors';

function world({ assignee = 'qa' } = {}) {
  const issue = badIssue();
  issue.fields.assignee = { accountId: assignee, displayName: 'Sam', accountType: 'atlassian' };
  const db = new Map();
  const expires = new Map();
  let clock = 0;
  function advance(ms) {
    clock += ms;
    for (const [key, until] of expires) if (clock >= until) {
      db.delete(key);
      expires.delete(key);
    }
  }
  const comments = [];
  const denied = new Set();
  let posts = 0;

  const store = {
    async get(key) { return db.get(key); },
    async set(key, value, options) {
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && db.has(key)) throw new Error('KEY_EXISTS');
      db.set(key, value);
      if(options?.ttl?.unit==='MINUTES') expires.set(key,clock+options.ttl.value*60000);
    },
  };

  const clientFor = (accountId) => {
    const permit = () => {
      if (!denied.has(accountId)) return;
      const error = new Error('Jira rejected issue ' + issue.key + ' (HTTP 403)');
      error.name = 'JiraError';
      error.status = 403;
      throw error;
    };
    return {
      async getIssueRaw(key) {
        permit();
        assert.equal(key, issue.key);
        return structuredClone(issue);
      },
      async latestComment() {
        permit();
        return comments.length ? structuredClone(comments[comments.length - 1]) : null;
      },
      async addComment(key, body) {
        permit();
        posts += 1;
        const id = String(100 + posts);
        issue.fields.updated = '2026-12-18T00:0' + posts + ':00.000+0000';
        comments.push({ id, body: structuredClone(body), author: { accountId }, created: issue.fields.updated, updated: issue.fields.updated });
        return id;
      },
    };
  };

  const read = (actor, expected = null) => handoff(clientFor(actor), store, issue.key, actor, expected);
  const propose = async (actor, plan = PLAN) => {
    const client = clientFor(actor);
    const preview = await relayReview(client, issue.key, { plan });
    assert.equal(preview.ok, true, preview.message);
    return relayReview(client, issue.key, { plan, revision: preview.revision }, true, store);
  };
  const slots = () => [...db.keys()].filter((key) => key.startsWith('relay-accepted-'));

  return { issue, db, comments, denied, store, clientFor, read, propose, slots, advance,
    get posts() { return posts; } };
}

test('only the assigned account can take over; every other account is refused', async () => {
  const w = world();
  const posted = await w.propose('host');
  assert.equal(posted.indexed, true);

  for (const actor of ['host', 'observer']) {
    const view = await w.read(actor);
    assert.equal(view.ok, true);
    assert.equal(view.canAccept, false);
    assert.equal((await w.read(actor, view.version)).ok, false);
  }
  assert.equal(w.slots().length, 0);
  assert.equal(w.posts, 1);

  const owner = await w.read('qa');
  assert.equal(owner.canAccept, true);
  const accepted = await w.read('qa', owner.version);
  assert.equal(accepted.ok, true);
  assert.ok(accepted.acceptedAt);
  assert.equal(w.slots().length, 1);

  for (const actor of ['host', 'observer']) {
    const view = await w.read(actor);
    assert.equal(view.acceptedAt, accepted.acceptedAt);
    assert.equal(view.canAccept, false);
    assert.equal((await w.read(actor, view.version)).ok, false);
  }
  assert.equal(w.slots().length, 1);
  assert.equal(w.posts, 1);
  assert.doesNotMatch(JSON.stringify([...w.db]), /Android|Sam|PROJ-88|qa|host/);
});

test('a reassignment withdraws the receipt and the old token is dead for both accounts', async () => {
  const w = world();
  await w.propose('host');
  const first = await w.read('qa');
  const accepted = await w.read('qa', first.version);
  assert.ok(accepted.acceptedAt);

  w.issue.fields.assignee = { accountId: 'second', displayName: 'Lee', accountType: 'atlassian' };
  w.issue.fields.updated = '2026-12-19T00:00:00.000+0000';

  for (const actor of ['qa', 'second']) {
    const stale = await w.read(actor);
    assert.equal(stale.ok, false);
    assert.equal(stale.kind, 'recheck');
    assert.match(stale.message,/assignee and blockers.*new proposal/i);
    assert.equal(stale.acceptedAt, undefined);
    assert.equal(stale.plan, undefined);
    assert.equal((await w.read(actor, first.version)).ok, false);
  }
  const brief = await relayBrief(w.clientFor('observer'), w.store, w.issue.key);
  assert.equal(brief.handoffStatus, 'recheck');
  assert.match(brief.text,/assignee and blockers.*new proposal/i);
  assert.equal(brief.acceptedAt, undefined);
  assert.equal(brief.proposal, undefined);

  await w.propose('host', 'Roll back to 25%');
  const next = await w.read('second');
  assert.equal(next.canAccept, true);
  assert.equal((await w.read('second', next.version)).ok, true);
  assert.equal(w.slots().length, 2);
});

test('repeated takeover by the same account is one durable receipt', async () => {
  const w = world();
  await w.propose('host');
  const view = await w.read('qa');
  const [a, b] = await Promise.all([w.read('qa', view.version), w.read('qa', view.version)]);
  assert.equal(a.ok, true);
  assert.equal(b.ok, true);
  assert.ok(a.acceptedAt);
  assert.equal(a.acceptedAt, b.acceptedAt);
  const again = await w.read('qa', view.version);
  assert.equal(again.acceptedAt, a.acceptedAt);
  assert.equal(w.slots().length, 1);
  assert.equal(w.posts, 1);
  assert.equal((await w.read('qa')).canAccept, false);
  assert.equal((await w.read('qa', 'not-a-version')).ok, false);
});

test('old receipts die when the evidence they attested to drifts', async () => {
  const drift = [
    ['the issue is reassigned', (w) => {
      w.issue.fields.assignee = { accountId: 'second', displayName: 'Lee', accountType: 'atlassian' };
      w.issue.fields.updated = '2026-12-19T00:00:00.000+0000';
    }],
    ['the blocker clears', (w) => {
      w.issue.fields.issuelinks[0].inwardIssue.fields.status.statusCategory.key = 'done';
      w.issue.fields.updated = '2026-12-19T00:00:00.000+0000';
    }],
    ['the proposal is edited', (w) => { w.comments[0].body.content[1].content[0].text = 'Roll back to 25%'; }],
    ['the proposal is replaced', (w) => {
      w.comments.push({ id: '999', body: adf('Looks good to me'), author: { accountId: 'observer' }, updated: '2026-12-19T00:00:00.000+0000' });
    }],
    ['the proposal is deleted', (w) => { w.comments.length = 0; }],
    ['the issue is edited', (w) => { w.issue.fields.updated = '2026-12-19T00:00:00.000+0000'; }],
  ];
  for (const [label, mutate] of drift) {
    const w = world();
    await w.propose('host');
    const view = await w.read('qa');
    assert.ok((await w.read('qa', view.version)).acceptedAt, label);
    mutate(w);
    const after = await w.read('qa');
    assert.equal(after.ok, false, label);
    assert.equal(after.acceptedAt, undefined, label);
    assert.equal(after.plan, undefined, label);
    assert.equal((await w.read('qa', view.version)).ok, false, label);
    const brief = await relayBrief(w.clientFor('qa'), w.store, w.issue.key);
    assert.notEqual(brief.handoffStatus, 'accepted', label);
    assert.equal(brief.acceptedAt, undefined, label);
    assert.equal(brief.proposal, undefined, label);
  }
});

test('a token from a superseded proposal cannot accept its replacement', async () => {
  const w = world();
  await w.propose('host', 'Plan A');
  const first = await w.read('qa');
  await w.propose('host', 'Plan B');
  const second = await w.read('qa');
  assert.notEqual(second.version, first.version);
  assert.equal((await w.read('qa', first.version)).ok, false);
  assert.ok((await w.read('qa', second.version)).acceptedAt);
  assert.equal(w.slots().length, 1);
  assert.equal(w.posts, 2);
});

test('an account without Jira access neither reads nor accepts, and writes nothing', async () => {
  const w = world();
  await w.propose('host');
  const view = await w.read('qa');
  w.denied.add('outsider');
  await assert.rejects(w.read('outsider'), /403/);
  await assert.rejects(w.read('outsider', view.version), /403/);
  await assert.rejects(relayBrief(w.clientFor('outsider'), w.store, w.issue.key), /403/);
  assert.equal(w.slots().length, 0);
  assert.equal((await w.read('qa', view.version)).ok, true);
  assert.equal(w.slots().length, 1);
});

test('a denied post reports permission failure and another account can retry after the reservation', async () => {
  const w = world();
  const host = w.clientFor('host');
  const outsider = w.clientFor('observer');
  const review = await relayReview(host, w.issue.key, { plan: PLAN });
  const same = await relayReview(outsider, w.issue.key, { plan: PLAN });
  assert.equal(same.revision, review.revision);

  // Jira refuses the other account outright, so nothing was written.
  outsider.addComment = async () => {
    const error = new Error('Jira rejected comment (HTTP 403)');
    error.name = 'JiraError';
    error.status = 403;
    throw error;
  };
  const denied = await relayReview(outsider, w.issue.key, { plan: PLAN, revision: same.revision }, true, w.store);
  assert.equal(denied.kind,'forbidden');
  assert.match(denied.message,/permission/);
  w.advance(119999);
  assert.equal((await w.propose('host')).kind,'unreserved');
  assert.equal(w.posts, 0);
  w.advance(1);
  const posted = await relayReview(host, w.issue.key, { plan: PLAN, revision: review.revision }, true, w.store);
  assert.equal(posted.ok, true, posted.message);
  assert.equal(w.posts, 1);
});

test('a lost response after a write cannot trigger a second account to immediately repost', async () => {
  const w = world();
  const host = w.clientFor('host');
  const write = host.addComment;
  host.addComment = async (...args) => {
    await write(...args);
    throw new Error('response lost');
  };
  const {revision} = await relayReview(host,w.issue.key,{plan:PLAN});
  await assert.rejects(relayReview(host,w.issue.key,{plan:PLAN,revision},true,w.store),/response lost/);
  const retry = await relayReview(w.clientFor('qa'),w.issue.key,{plan:PLAN,revision},true,w.store);
  assert.equal(retry.ok,false);
  assert.equal(w.posts,1);
  assert.equal(w.comments.length,1);
});

const withdraw = (w,actor,version)=>withdrawHandoff(w.clientFor(actor),w.store,w.issue.key,actor,version);

test('only the original author with current access can withdraw the exact posted version',async()=>{
  const w=world();
  const post=await w.propose('host');
  const h=await w.read('host');
  assert.equal(h.canWithdraw,true);
  for(const other of ['qa','observer']){
    assert.equal((await w.read(other)).canWithdraw,false);
    assert.equal((await withdraw(w,other,h.version)).ok,false);
  }
  w.denied.add('host');
  await assert.rejects(withdraw(w,'host',h.version),/403/);
  w.denied.clear();
  const accepted=await w.read('qa',h.version);
  assert.ok(accepted.acceptedAt);
  const result=await withdraw(w,'host',h.version);
  assert.equal(result.withdrawn,true);
  assert.equal(result.commentId,post.commentId);
  assert.equal(w.posts,1);
  assert.equal(w.slots().length,1);
  assert.equal((await w.read('qa',h.version)).ok,false);
  const brief=await relayBrief(w.clientFor('qa'),w.store,w.issue.key);
  assert.equal(brief.handoffStatus,'recheck');
  assert.match(brief.text,/withdrew/);
  assert.equal(brief.proposal,undefined);
  assert.equal(brief.acceptedAt,undefined);
  assert.doesNotMatch(JSON.stringify([...w.db]),/Android|Sam|qa|host/);
  await w.propose('host','Hold both platforms');
  const fresh=await w.read('qa');
  assert.equal(fresh.canAccept,true);
  assert.equal((await withdraw(w,'host',h.version)).ok,false);
  assert.ok((await w.read('qa',fresh.version)).acceptedAt);
});

test('withdrawal racing with acceptance wins even if the acceptance record was written',async()=>{
  const w=world();
  await w.propose('host');
  const pending=await w.read('qa');
  const set=w.store.set;
  w.store.set=async(k,v,o)=>{
    await set(k,v,o);
    if(k.startsWith('relay-accepted-'))assert.equal((await withdraw(w,'host',pending.version)).ok,true);
  };
  assert.equal((await w.read('qa',pending.version)).ok,false);
  assert.equal((await w.read('host')).kind,'recheck');
  assert.equal(w.posts,1);
});

test('withdrawal is not claimed after a storage error and never follows a reassignment',async()=>{
  const w=world();
  await w.propose('host');
  const h=await w.read('host');
  const set=w.store.set;
  w.store.set=async()=>{throw Error('unavailable');};
  assert.equal((await withdraw(w,'host',h.version)).ok,false);
  w.store.set=set;
  assert.equal((await w.read('qa')).canAccept,true);
  w.issue.fields.assignee.accountId='replacement';
  assert.equal((await withdraw(w,'host',h.version)).ok,false);
  assert.equal((await w.read('replacement')).kind,'recheck');
});

test('a changed source lets only the author retire the last exact comment after a fresh check',async()=>{
  const w=world();
  const {commentId}=await w.propose('host');
  const old=await w.read('host');
  const initial=w.issue.fields.updated;
  w.issue.fields.updated='later';
  const view=await w.read('host');
  assert.equal(view.ok,false);
  assert.equal(view.plan,undefined);
  assert.equal(view.acceptedAt,undefined);
  assert.equal(view.retirement.commentId,commentId);
  assert.equal(JSON.stringify(view).includes(old.version),false);
  assert.notEqual(view.retirement.version,old.version);
  const token=view.retirement.version;
  assert.equal((await w.read('qa')).retirement,undefined);
  assert.equal((await w.read('qa',token)).ok,false);
  assert.equal((await withdraw(w,'qa',token)).ok,false);
  assert.equal((await withdraw(w,'host',old.version)).ok,false);
  w.issue.fields.updated='later again';
  assert.equal((await withdraw(w,'host',token)).ok,false);
  const fresh=(await w.read('host')).retirement;
  assert.equal((await withdraw(w,'host',fresh.version)).withdrawn,true);
  assert.match((await w.read('host')).message,/withdrew/);
  w.issue.fields.updated=initial;
  assert.match((await w.read('qa')).message,/withdrew/);
  assert.equal((await w.read('qa',old.version)).ok,false);
  assert.equal(w.posts,1);
  assert.equal(w.slots().length,0);
});

test('an obsolete withdrawal cannot target a replacement, edited comment or inaccessible issue',async()=>{
  const w=world();
  await w.propose('host');
  w.issue.fields.updated='later';
  const token=(await w.read('host')).retirement.version;
  w.denied.add('host');
  await assert.rejects(withdraw(w,'host',token),/403/);
  w.denied.clear();
  w.comments[0].body.content[1].content[0].text='Edited';
  assert.equal((await w.read('host')).retirement,undefined);
  assert.equal((await withdraw(w,'host',token)).ok,false);
  await w.propose('host','New proposal');
  assert.equal((await withdraw(w,'host',token)).ok,false);
  assert.equal((await w.read('qa')).canAccept,true);
});
test('known denial leaves the revision immediately available to an authorized host', async () => {
  const w = world();
  const reader = w.clientFor('observer');
  let checks = 0;
  reader.commentPermission = async key => {
    assert.equal(key, w.issue.key);
    checks++;
    return false;
  };
  const preview = await relayReview(reader, w.issue.key, {plan:PLAN});
  assert.equal(checks, 0);
  const denied = await relayReview(reader, w.issue.key, {plan:PLAN,revision:preview.revision}, true, w.store);
  assert.equal(checks, 1);
  assert.equal(denied.kind, 'forbidden');
  assert.doesNotMatch(denied.message, /minute|expire/);
  assert.equal(w.posts, 0);
  assert.equal(w.db.size, 0);
  assert.equal((await w.propose('host')).ok, true);
  assert.equal(w.posts, 1);
});

test('restoring the text of a withdrawn comment cannot revive its handoff',async()=>{
  const w=world();
  await w.propose('host');
  const comment=w.comments[0];
  comment.created=comment.updated;
  const original=await w.read('host');
  assert.equal((await withdraw(w,'host',original.version)).withdrawn,true);
  const body=structuredClone(comment.body);
  comment.body.content[1].content[0].text='Edited elsewhere';
  comment.updated='2026-12-19T01:00:00.000+0000';
  assert.equal((await w.read('qa')).ok,false);
  comment.body=body;
  comment.updated='2026-12-19T02:00:00.000+0000';
  // The comment endpoint can be fresher than the issue read.
  const view=await w.read('qa');
  assert.equal(view.ok,false);
  assert.match(view.message,/withdrew/);
  assert.equal(view.canAccept,undefined);
  assert.equal((await w.read('qa',original.version)).ok,false);
  w.issue.fields.updated=comment.updated;
  const host=await w.read('host');
  assert.match(host.message,/withdrew/);
  assert.equal(host.retirement,undefined);
  assert.equal(w.slots().length,0);
  await w.propose('host','Review a new proposal');
  assert.equal((await w.read('qa')).canAccept,true);
});

test('an edited comment with matching text needs a fresh proposal even before issue metadata catches up',async()=>{
  const w=world();
  await w.propose('host');
  const original=await w.read('qa');
  w.comments[0].created=w.comments[0].updated;
  w.comments[0].updated='2026-12-19T01:00:00.000+0000';
  assert.equal((await w.read('qa',original.version)).ok,false);
  const current=await w.read('qa');
  assert.equal(current.kind,'recheck');
  assert.equal(current.canAccept,undefined);
  assert.equal(w.slots().length,0);
});

test('missing or malformed creation and edit times cannot authorize acceptance',async()=>{
  for(const field of ['created','updated']){
    for(const stamp of [undefined,'not-a-date']){
      const w=world();
      await w.propose('host');
      const h=await w.read('qa');
      w.comments[0][field]=stamp;
      assert.equal((await w.read('qa',h.version)).ok,false);
      assert.equal((await w.read('qa')).kind,'recheck');
      assert.equal(w.slots().length,0);
    }
  }
});

test('an author retry after a lost withdrawal response confirms only the same visible version',async()=>{
  for(const stale of [false,true]){
    const w=world();
    await w.propose('host');
    if(stale)w.issue.fields.updated='new issue version';
    const view=await w.read('host');
    const token=(view.retirement||view).version;
    const first=await withdraw(w,'host',token);
    assert.equal(first.withdrawn,true);
    const count=w.db.size;
    const set=w.store.set;
    let attempts=0;
    w.store.set=async(...args)=>{attempts++;return set(...args);};
    assert.deepEqual(await withdraw(w,'host',token),first);
    assert.equal(attempts,0);
    assert.equal(w.db.size,count);
    assert.equal((await withdraw(w,'qa',token)).ok,false);
    assert.equal((await w.read('host')).retirement,undefined);
    w.denied.add('host');
    await assert.rejects(withdraw(w,'host',token),/403/);
    w.denied.clear();
    w.issue.fields.updated='changed again';
    assert.equal((await withdraw(w,'host',token)).ok,false);
    await w.propose('host','A new release plan');
    assert.equal((await withdraw(w,'host',token)).ok,false);
    assert.equal((await w.read('qa')).canAccept,true);
  }
});

test('losing access during acceptance cannot leave a receipt that reappears on access restoration', async () => {
  const w=world();
  await w.propose('host');
  const view=await w.read('qa');
  const get=w.store.get;
  w.store.get=async key=>{
    const result=await get(key);
    if(key.startsWith('relay-retired-'))w.denied.add('qa');
    return result;
  };
  await assert.rejects(w.read('qa',view.version),/403/);
  w.store.get=get;
  w.denied.clear();
  assert.equal((await w.read('host')).acceptedAt,null);
  assert.deepEqual(w.slots(),[]);
});

test('an evidence or comment change while checking withdrawal prevents an acceptance write', async () => {
  for(const change of [
    w=>w.issue.fields.assignee.accountId='other',
    w=>w.issue.fields.issuelinks[0].inwardIssue.fields.status.statusCategory.key='done',
    w=>w.comments[0].updated='2026-12-18T00:03:00Z',
    w=>w.comments[0].body.content[1].content[0].text='Ship at 25%',
    w=>w.comments.push({...w.comments[0],id:'202'}),
    w=>w.comments.pop(),
  ]){
    const w=world();
    await w.propose('host');
    const view=await w.read('qa');
    const get=w.store.get;
    w.store.get=async key=>{
      const result=await get(key);
      if(key.startsWith('relay-retired-')){
        w.store.get=get;
        change(w);
      }
      return result;
    };
    assert.equal((await w.read('qa',view.version)).ok,false);
    assert.deepEqual(w.slots(),[]);
    assert.equal(w.posts,1);
  }
});

test('a changed assignee or blocker during reservation stops the Jira comment before posting',async()=>{
  for(const change of [
    w=>w.issue.fields.assignee.accountId='other',
    w=>w.issue.fields.issuelinks[0].inwardIssue.fields.status.statusCategory.key='done',
  ]){
    const w=world();
    const save=w.store.set;
    w.store.set=async(...args)=>{
      await save(...args);
      if(args[0].startsWith('relay-post-')){
        w.store.set=save;
        change(w);
      }
    };
    const result=await w.propose('host');
    assert.equal(w.posts,0);
    assert.equal(result.ok,false);
    assert.match(result.message,/review/i);
    assert.equal((await w.propose('host')).indexed,true);
    assert.equal(w.posts,1);
  }
});

function changeDuringLookup(w,prefix,change){
  const get=w.store.get;
  w.store.get=async key=>{
    const value=await get(key);
    if(key.startsWith(prefix)){
      w.store.get=get;
      change(w);
    }
    return value;
  };
}

test('a stale author view cannot offer withdrawal of a replaced or hidden comment',async()=>{
  for(const change of [
    w=>w.comments.push({...w.comments[0],id:'202'}),
    w=>w.comments[0].body.content[1].content[0].text='Different plan',
    w=>w.comments.pop()
  ]){
    const w=world();
    await w.propose('host');
    w.issue.fields.assignee.accountId='other';
    changeDuringLookup(w,'relay-retired-',change);
    const view=await w.read('host');
    assert.equal(view.retirement,undefined);
    assert.equal(view.ok,false);
  }
});

test('withdrawal revalidates the source and exact visible comment after storage reads',async()=>{
  for(const stale of [true,false]){
    for(const change of [
      w=>w.comments.push({...w.comments[0],id:'202'}),
      w=>w.comments[0].author.accountId='other',
      w=>w.comments[0].updated='2026-12-19T08:10:00Z',
      w=>w.comments[0].body.content[1].content[0].text='Different plan',
      w=>w.comments.pop(),
      w=>w.issue.fields.assignee.accountId='next'
    ]){
      const w=world();
      await w.propose('host');
      if(stale)w.issue.fields.assignee.accountId='other';
      const view=await w.read('host');
      const {version}=stale?view.retirement:view;
      changeDuringLookup(w,'relay-retired-',change);
      assert.equal((await withdraw(w,'host',version)).ok,false);
      assert.equal([...w.db.keys()].some(k=>k.startsWith('relay-retired-')),false);
      assert.equal(w.posts,1);
    }
  }
});

test('even a withdrawal retry must retain Jira access through the last storage read',async()=>{
  const w=world();
  await w.propose('host');
  const {version}=await w.read('host');
  assert.equal((await withdraw(w,'host',version)).withdrawn,true);
  changeDuringLookup(w,'relay-retired-',w=>w.denied.add('host'));
  await assert.rejects(withdraw(w,'host',version),/403/);
  assert.equal([...w.db.keys()].filter(k=>k.startsWith('relay-retired-')).length,1);
});

test('pending actions and accepted receipts remain bound to Jira through the last storage read',async()=>{
  for(const accepted of [false,true]){
    for(const change of [
      w=>w.issue.fields.assignee.accountId='other',
      w=>w.comments.push({...w.comments[0],id:'202'}),
      w=>w.comments.pop()
    ]){
      const w=world();
      await w.propose('host');
      const view=await w.read('qa');
      if(accepted)assert.ok((await w.read('qa',view.version)).acceptedAt);
      changeDuringLookup(w,'relay-retired-',change);
      const current=await w.read(accepted?'host':'qa');
      assert.equal(current.ok,false);
      for(const key of ['acceptedAt','canAccept','canWithdraw','version','plan']){
        assert.equal(current[key],undefined);
      }
    }
  }
});

test('an access change during the retirement lookup cannot leak a verified brief',async()=>{
  const w=world();
  await w.propose('host');
  const {version}=await w.read('qa');
  await w.read('qa',version);
  changeDuringLookup(w,'relay-retired-',w=>w.denied.add('observer'));
  await assert.rejects(relayBrief(w.clientFor('observer'),w.store,w.issue.key),/403/);
});
