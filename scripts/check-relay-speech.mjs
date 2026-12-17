// Optional offline system test. Input is the output of recognize-relay.py.
// The Vivic harness supplies the provider boundary, not the transcript.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import assert from 'node:assert/strict';
import {harness,llmText} from '../work/vivic-live/vivic-live/test/helpers.ts';
import {makeRoom} from '../src/forge-app/src/live/room.js';
import {answer} from '../src/forge-app/src/live/dialogue.js';
const continuous=process.argv.includes('--continuous');
const folder=continuous?'relay-continuous':'relay-speech';
const results=JSON.parse(readFileSync(new URL('../work/'+folder+'/results.json',import.meta.url),'utf8'));
const samples=new Map(continuous?[]:results.map(r=>[r.sample,r.text]));
const fixture={key:'DEMO-248',pending:[{key:'DEMO-319',status:'Testing'}],assignee:'Unassigned'};
const dir=new URL('../outputs/'+folder+'/',import.meta.url);
mkdirSync(dir,{recursive:true});
const report=[];
for(const voice of continuous?['David','Zira','David-hey','Zira-hey']:['David','Zira']){
  const other=voice==='David'?'Zira':'David';
  const sequence=continuous?results[voice].map((r,i)=>voice+'-'+i):[voice+'-0',other+'-1',voice+'-2',other+'-3',voice+'-5',other+'-4',voice+'-6',other+'-7'];
  assert.equal(sequence.length,8,voice+' VAD boundaries');
  let clock=0;
  const h=harness({llm:()=>llmText('[[SILENT]]')});
  let state;
  const calls=[];
  const room=makeRoom((action,args)=>{
    calls.push(action);
    assert.notEqual(action,'postRelay');
    if(action==='meetingEvidence')assert.deepEqual(args,{});
    return {ok:true,sourceId:'test',evidence:fixture,review:{...fixture,plan:args.plan},revision:'test'};
  },s=>state=s,()=>{},()=>clock);
  const rows=[],events=[];
  try{
    for(const [i,id] of sequence.entries()){
      const span=continuous?results[voice][i]:null;
      if(span){
        assert.ok(span.start*1000>=clock && span.end>span.start);
        clock=span.end*1000;
        samples.set(id,span.text);
      }
      const transcript=samples.get(id);
      assert.ok(transcript,id);
      h.asr.say(transcript,true,String(i));
      const event=h.find('input.transcript.done')[events.length];
      if(!event && i===2){
        assert.equal(state.checked.review.plan,samples.get(sequence[1]));
        assert.match(transcript,/^okay[.!]?$/i);
        rows.push({id,span,transcript,kind:'filtered by Vivic',answer:null});
        continue;
      }
      assert.ok(event,id);
      events.push(event);
      await room.accept(event.data.text);
      if(i===0||i===1){
        if(i===1)assert.equal(state.checked,null);
        await room.select(i+1);
        assert.equal(state.checked.review.plan,transcript);
        assert.match(transcript,i===0?/25%/:/\b5%/);
      }
      if(i===3)assert.equal(state.query,null);
      if(i>=2)assert.equal(state.checked?.review.plan,samples.get(sequence[1]));
      if(continuous){
        if(i===3)assert.equal(calls.length,2);
        if(i===4 && /^really\b/i.test(transcript))assert.equal(state.query,null);
        if(i===4 && voice.endsWith('-hey'))assert.equal(state.query?.topic,'blockers');
        if(i===5 && voice.endsWith('-hey'))assert.equal(state.query?.topic,'owner');
        if(i===7)assert.equal(state.query,null);
      }
      rows.push({id,span,transcript,kind:state.turns[0].kind,answer:state.query?answer(state.evidence,state.query.topic,false):null});
    }
    const wire=events.map(e=>JSON.stringify(e)).join('\n')+'\n';
    room.reset();
    room.importEvents(wire);
    assert.deepEqual(calls,['reviewRelay','reviewRelay',...(rows[4].answer?['meetingEvidence','meetingEvidence']:[])]);
    assert.equal(state.turns.at(-1).replacedBy,2);
    assert.equal(state.turns.filter(t=>t.invalidates&&!t.replacedBy).length,1);
    writeFileSync(new URL(voice+'.jsonl',dir),wire);
    report.push({voice,rows,calls});
    console.log(voice,'wake',!!rows[4].answer,'follow-up',!!rows[5].answer,'actions',calls);
  }finally{h.session.close();}
}
writeFileSync(new URL('report.json',dir),JSON.stringify(report,null,2)+'\n');
