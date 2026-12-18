const prompts={owner:'Hey Relay, who owns it?',blockers:'Hey Relay, what is blocking us?',status:'Hey Relay, what is the status?'};

// Keep polling during a Jira read so a newer command can cancel the reply.
export function liveLink({invoke,room,voice,view,show,speak}){
  let active,serial=0;
  function disconnect(message='Disconnected'){
    const old=active;
    if(!old)return;
    active=null;
    serial++;
    clearTimeout(old.timer);
    voice.stopAudio();
    show(message,false);
    void send(old,'disconnect').catch(()=>{});
  }
  function send(a,op){
    const pulse=op==='next' && Date.now()-a.lastPulse>5000;
    if(pulse)a.lastPulse=Date.now();
    return invoke('voiceLink',{issueKey:a.key,code:a.code,n:a.n,op,pulse});
  }
  async function deliver(a,command,revisionAt){
    const n=a.n-1;
    const generation=++serial;
    const stopped=voice.stopAudio();
    const stillCurrent=()=>a===active&&generation===serial;
    if(command==='interrupt'){show(stopped?'Playback interrupted':'Listening for the next turn…',true);return;}
    if(command==='revise'){
      room.deskRevision(revisionAt);
      show('Proposal changed in Vivic Live. Restate it here to review.',true);
      return;
    }
    if(command==='stop'){
      room.accept('Stop.');
      show('Playback stopped',true);
      return;
    }
    if(!Object.hasOwn(prompts,command)||view().posting)return;
    show('Checking '+command+' in Jira…',true);
    const read=room.accept(prompts[command]);
    if(!read){show('No fresh Jira read. Ask again after clearing the session.',true);return;}
    const query=view().query;
    await read;
    if(!stillCurrent()||!query||view().query!==query)return;
    const s=view();
    if(!s.evidence||s.sourceError||s.checking||s.refreshing){
      show('No verified answer. Ask again.',true);return;
    }
    show('Answered '+command+' · '+a.key,true);
    speak(s.evidence,command,clip=>invoke('voiceLink',{issueKey:a.key,code:a.code,n,op:'cue',clip}));
  }
  async function poll(a){
    if(active!==a)return;
    try{
      const result=await send(a,'next');
      if(active!==a)return;
      if(!result?.ok)throw Error();
      if(result.command){
        a.n++;
        void deliver(a,result.command,result.revisionAt).catch(()=>{if(active===a)disconnect('Voice command failed');});
      }
      a.timer=setTimeout(()=>poll(a),result.command?100:650);
    }catch{if(active===a)disconnect('Link ended. Pair again with a fresh code.');}
  }
  async function connect(key,code){
    if(active){disconnect();return;}
    if(!key||!/^[a-f0-9]{32}$/.test(code)){show('Choose an issue and enter the 32-character code.',false);return;}
    const a=active={key,code,n:1,lastPulse:Date.now()};
    show('Pairing…',true);
    try{
      const res=await send(a,'connect');
      if(active!==a)return;
      if(!res?.ok)throw Error();
      show('Listening for Vivic commands · '+key,true);
      void poll(a);
    }catch{if(active===a)disconnect('Pairing failed. Use a fresh code.');}
  }
  return {connect,disconnect};
}
