import { mount } from './app.js';
import { issueEvidence, reviewPlan } from '../core/relay.js';
const key='DEMO-248';
let proposal={plan:'Android only at 5%. Stop if checkout errors exceed 1%.',version:'1',acceptedAt:null};
mount({
  context:async()=>({simulated:true,extension:{issue:{key}}}),
  invoke:async(action,{plan,version})=>{
    await new Promise(resolve=>setTimeout(resolve,450));
    if(action==='postRelay'){
      proposal={plan,version:String(Number(proposal.version)+1),acceptedAt:null};
      return {ok:true,commentId:proposal.version};
    }
    const fields={assignee:{displayName:'Sam',accountId:'demo'},status:{name:'In review'},
      issuelinks:[{type:{name:'Blocks'},inwardIssue:{key:'DEMO-319',fields:{status:{name:'QA pending',statusCategory:{key:'new'}}}}}]};
    if(action==='meetingEvidence')return {ok:true,sourceId:'demo',evidence:issueEvidence({key,fields})};
    if(action==='acceptHandoff'||action==='readHandoff'){
      if(action==='acceptHandoff'){
        if(version!==proposal.version)return {ok:false};
        proposal.acceptedAt??=new Date().toISOString();
      }
      return {ok:true,...proposal,sourceId:'demo',commentId:proposal.version,evidence:issueEvidence({key,fields}),
        canAccept:!proposal.acceptedAt,assignee:'Sam'};
    }
    return {ok:true,sourceId:'demo',revision:'local',review:reviewPlan({key,fields},plan)};
  },
});
