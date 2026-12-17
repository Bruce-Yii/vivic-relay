import {randomBytes} from 'node:crypto';
import {writeFileSync,readFileSync} from 'node:fs';
const path=new URL('../work/vivic-code.txt',import.meta.url);
if(process.argv[1] && import.meta.url===(await import('node:url')).pathToFileURL(process.argv[1]).href){
  const code=randomBytes(16).toString('hex');
  writeFileSync(path,code,{mode:0o600});
  console.log('Enter the sender code from work/vivic-code.txt in Connect Vivic Live. Then run vivic-stream.mjs --jira.');
}

export function connectSender(onFailure=()=>{}){
  const code=readFileSync(path,'utf8').trim();
  const url=new URL(readFileSync(new URL('../work/vivic-url.txt',import.meta.url),'utf8').trim());
  if(!/^[0-9a-f]{32}$/.test(code)||url.protocol!=='https:'||!/^([a-z0-9-]+\.)+(atlassian-dev\.net|webtrigger\.atlassian\.app)$/.test(url.hostname))
    throw Error('Generate a new code and configure the Forge web trigger URL.');
  let n=0,chain=Promise.resolve(),failed=false;
  return {
    async ping(){
      const r=await fetch(url,{method:'POST',body:JSON.stringify({code,n:0,command:'ping'}),
        headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(7000)});
      if(r.status!==202)throw Error('No active Jira meeting. Pair again.');
    },
    send(command,onCue){
      const number=++n;
      const body=JSON.stringify({code,n:number,command});
      chain=chain.then(async()=>{
        if(failed)return;
        const res=await fetch(url,{method:'POST',body,headers:{'Content-Type':'application/json'},
          redirect:'error',signal:AbortSignal.timeout(10000)});
        if(res.status!==202)throw Error('HTTP '+res.status);
        console.error('Forge queued',command,Date.now());
        if(onCue)void (async()=>{
          const end=Date.now()+8500;
          while(!failed && number===n && Date.now()<end){
            await new Promise(resolve=>setTimeout(resolve,350));
            if(number!==n || failed)return;
            const reply=await fetch(url,{method:'POST',body:JSON.stringify({code,n:number,command:'cue'}),
              headers:{'Content-Type':'application/json'},redirect:'error',signal:AbortSignal.timeout(3000)});
            if(reply.status===202){await reply.text();continue;}
            if(reply.status!==200)return;
            const clip=await reply.text();
            if(!failed && number===n && Date.now()<end && /^(app|person|vacant|blocked|clear|status)$/.test(clip))onCue(clip);
            return;
          }
        })().catch(()=>console.error('Desk summary unavailable'));
      }).catch(e=>{failed=true;onFailure();console.error('Pairing failed. Reconnect with a new code.',e.message);});
    },
    async flush(){await chain;if(failed)throw Error('Vivic command delivery failed');}
  };
}
