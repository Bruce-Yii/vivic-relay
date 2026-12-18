import {createHash} from 'node:crypto';
import {meetingIssue} from './relayService.js';

const ttl={ttl:{unit:'MINUTES',value:12},keyPolicy:'FAIL_IF_EXISTS'};
const digest=s=>createHash('sha256').update(s).digest('hex');
const valid=code=>typeof code==='string' && /^[a-f0-9]{32}$/.test(code);
const slot=code=>'voice-'+digest(code);
const allowed=new Set(['owner','blockers','status','stop','interrupt','revise']);
const seq=n=>Number.isInteger(n)&&n>0&&n<=200;
const cues={owner:['app','person','vacant'],blockers:['clear','blocked'],status:['status']};

// This endpoint cannot read Jira. Only a signed-in meeting window can bind a
// fresh sender code. Each numbered event is immutable and expires on its own.
export async function receive(store,request,now=Date.now()){
  const reject={outputKey:'ignored'};
  if(request.method!=='POST'||typeof request.body!=='string'||request.body.length>200)return reject;
  try{
    const {code,n,command}=JSON.parse(request.body);
    const probe=command==='ping' && n===0;
    if(!valid(code)||(!probe&&(!seq(n)||(!allowed.has(command)&&command!=='cue'))))return reject;
    const key=slot(code);
    const lease=await store.get(key);
    if(!lease||lease.until<=now)return reject;
    if(command==='cue'){
      const answer=await store.get(key+'-cue-'+n);
      return answer && now-answer.at<8000 ? {outputKey:'cue'+answer.clip}:{outputKey:'queued'};
    }
    if(probe){
      const heartbeat=await store.get(key+'-alive');
      return heartbeat && now-heartbeat.at<18000?{outputKey:'queued'}:reject;
    }
    await store.set(key+'-'+n,{command,at:now},ttl);
    return {outputKey:'queued'};
  }catch{return reject;}
}

export async function voiceLink(store,{context,payload},now=Date.now()){
  const {code,op,n}=payload??{};
  const issue=meetingIssue(context,payload);
  if(!issue||!context.accountId||!valid(code))return {ok:false};
  const key=slot(code),binding=digest(JSON.stringify([issue,context.accountId]));
  if(op==='connect'){
    try{
      await store.set(key,{binding,until:now+600000},ttl);
      await store.set(key+'-alive',{at:now},{ttl:ttl.ttl});
      return {ok:true};
    }
    catch{return {ok:false};}
  }
  const lease=await store.get(key);
  if(lease?.binding!==binding||lease.until<=now)return {ok:false};
  if(op==='disconnect'){
    await store.set(key,{binding,until:0},{ttl:ttl.ttl});
    return {ok:true};
  }
  if(!seq(n))return {ok:false};
  if(op==='cue'){
    const event=await store.get(key+'-'+n);
    if(!event||now-event.at>10000||!cues[event.command]?.includes(payload.clip))return {ok:false};
    await store.set(key+'-cue-'+n,{clip:payload.clip,at:now},ttl);
    return {ok:true};
  }
  if(op!=='next')return {ok:false};
  if(payload.pulse===true)await store.set(key+'-alive',{at:now},{ttl:ttl.ttl});
  const event=await store.get(key+'-'+n);
  if(!event)return {ok:true};
  // A revision is a safety signal. Even delayed delivery must invalidate
  // an older plan. Never trust a sender's clock or use the later poll time.
  if(event.command==='revise')return {ok:true,command:'revise',revisionAt:event.at};
  return {ok:true,command:now-event.at>15000?'interrupt':event.command};
}
