// Optional upstream contract probe. No real microphone, Jira, model or external request.
import assert from 'node:assert/strict';
import {harness,llmText} from '../work/vivic-live/vivic-live/test/helpers.ts';
import {meetingStream,readMeeting} from '../src/forge-app/src/core/meeting.js';
import {reviewGate} from '../src/forge-app/src/core/relay.js';

const h=harness({llm:()=>llmText('[[SILENT]]')});
const stream=meetingStream(), gate=reviewGate(), seen=[];
const pending=Promise.withResolvers();
const lines=['Release Android at 25%.','Wait, only 5%.','嗯，那还挺好的','刚才失败的是哪条？'];
try {
  let old;
  for(const [i,line] of lines.entries()){
    h.asr.say(line,true,String(i));
    const events=await h.waitFor('input.transcript.done',i+1);
    const turn=stream.ingest(events[i],'The check is still running.');
    assert.equal(turn.index,i+1);
    if(turn.invalidates)gate.invalidate();
    if(i===0)old=gate.run(()=>pending.promise,result=>seen.push(result));
    if(i===1)await gate.run(async()=>turn.text,result=>seen.push(result));
    console.log(events[i].data.turn,turn.kind,turn.invalidates?'revise':'retain');
  }
  pending.resolve('Outdated release');
  await old;
  assert.deepEqual(seen,[lines[1]]);
  const replay=readMeeting(h.events.map(e=>JSON.stringify(e)).join('\n'));
  assert.deepEqual(replay.map(t=>t.kind),['question','ack','correction','statement']);
  console.log('RealtimeSession → Relay passed. Visible review:',seen[0]);
} finally { h.session.close(); }
