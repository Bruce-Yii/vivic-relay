import test from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import {badIssue} from './fixtures.js';

// Exercise the exported resolver and action together with only the Forge host
// and remote services replaced. No app credentials or live writes.
test('bundled Rovo action, meeting and panel share the same handoff across two accounts',async()=>{
  const code=buildSync({entryPoints:[fileURLToPath(new URL('../src/index.js',import.meta.url))],
    bundle:true,platform:'node',format:'cjs',write:false,external:['@forge/*']}).outputFiles[0].text;
  const issue=badIssue(), db=new Map(), comments=[];
  let actor='host',deny=false,mutations=0,permissionChecks=0;
  issue.fields.assignee={accountId:'receiver',displayName:'Sam'};
  const kvs={get:async k=>db.get(k),set:async(k,v)=>{
    assert.ok(!db.has(k));
    mutations++;
    db.set(k,v);
  }};
  const requestJira=async(url,init)=>{
    if(url.startsWith('/rest/api/3/issue/'+issue.id+'?fields=')){
      assert.equal(init.method??'GET','GET');
      return Response.json(issue);
    }
    if(url==='/rest/api/3/mypermissions?issueKey='+issue.key+'&permissions=ADD_COMMENTS'){
      permissionChecks++;
      return Response.json({permissions:{ADD_COMMENTS:{havePermission:actor==='host'}}});
    }
    assert.ok(url.startsWith('/rest/api/3/issue/'+issue.key));
    if(deny)return Response.json({}, {status:403});
    if(init.method==='POST'){
      mutations++;
      issue.fields.updated='2026-12-19T00:00:00Z';
      comments.unshift({...JSON.parse(init.body),id:'325',author:{accountId:actor},created:issue.fields.updated,updated:issue.fields.updated});
      return Response.json(comments[0]);
    }
    if(url.includes('/comment')){
      assert.match(url,/maxResults=1&orderBy=-created/);
      return Response.json({comments});
    }
    return Response.json(issue);
  };
  const local=createRequire(import.meta.url);
  const requireHost=id=>({
    '@forge/api':{asUser:()=>({requestJira}),route:String.raw},
    '@forge/resolver':{makeResolver:handlers=>handlers},
    '@forge/kvs':{kvs},
  })[id]??local(id);
  const mod={exports:{}};
  new Function('module','exports','require',code)(mod,mod.exports,requireHost);
  const {resolver,readRelayHandoff}=mod.exports;
  const lookup=key=>resolver.createdIssueKey({context:{moduleKey:'relay-project',
    extension:{project:{key}},accountId:actor},payload:{issueId:issue.id}});
  assert.deepEqual(await lookup('PROJ'),{ok:true,key:issue.key});
  assert.deepEqual(await lookup('OTHER'),{ok:false});
  assert.equal(mutations,0);
  const context={extension:{issue:{key:issue.key}},accountId:actor};
  const call=(name,payload={})=>resolver[name]({context:{...context,accountId:actor},payload});
  const question={context:{jira:{issueKey:issue.key}}};
  assert.equal((await readRelayHandoff(question)).handoffStatus,'unverified');
  const plan='Android at 5%';
  const preview=await call('reviewRelay',{plan});
  assert.equal(permissionChecks,0);
  actor='observer';
  assert.equal((await call('postRelay',{plan,revision:preview.revision})).kind,'forbidden');
  assert.equal(mutations,0);
  actor='host';
  const posted=await call('postRelay',{plan,revision:preview.revision});
  assert.equal(permissionChecks,2);
  assert.equal(posted.indexed,true);
  const host=await call('readHandoff');
  assert.equal(host.canAccept,false);
  assert.equal(host.canWithdraw,true);
  const count=mutations;
  const read=await readRelayHandoff({...question,version:host.version,accountId:'receiver',accept:true});
  assert.equal(read.handoffStatus,'proposed');
  assert.equal(mutations,count);
  actor='receiver';
  const assigned=await call('readHandoff');
  assert.equal(assigned.canAccept,true);
  assert.equal((await call('withdrawHandoff',{version:host.version,accountId:'host'})).ok,false);
  const receipt=await call('acceptHandoff',{version:assigned.version});
  assert.ok(receipt.acceptedAt);
  actor='host';
  const latest=await readRelayHandoff({issueKey:issue.key});
  assert.equal(latest.handoffStatus,'accepted');
  assert.equal(latest.proposal,plan);
  assert.equal(latest.commentId,posted.commentId);
  assert.equal(latest.acceptedAt,receipt.acceptedAt);
  assert.equal((await call('withdrawHandoff',{version:host.version})).withdrawn,true);
  const retired=await readRelayHandoff(question);
  assert.equal(retired.handoffStatus,'recheck');
  assert.equal(retired.proposal,undefined);
  assert.equal(retired.acceptedAt,undefined);
  actor='receiver';
  assert.equal((await call('acceptHandoff',{version:host.version})).ok,false);
  assert.equal(comments.length,1);
  issue.fields.assignee=null;
  assert.equal((await readRelayHandoff(question)).handoffStatus,'recheck');
  deny=true;
  const forbidden=await readRelayHandoff(question);
  assert.equal(forbidden.kind,'forbidden');
  assert.equal(forbidden.proposal,undefined);
  assert.equal(mutations,count+2);
});
