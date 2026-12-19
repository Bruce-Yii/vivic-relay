// No physical devices or network. Feed decoded Relay replies and delayed
// reflections through the desk's real PCM handler, then add a competing Stop.
import {spawnSync} from 'node:child_process';
import {setImmediate as flush} from 'node:timers/promises';
import {setup} from './desk-fixture.mjs';
import assert from 'node:assert/strict';

function read(path){
  const result=spawnSync('ffmpeg',['-v','error','-i',path,'-ac','1','-ar','16000','-f','f32le','pipe:1']);
  assert.equal(result.status,0,result.stderr?.toString());
  return new Float32Array(result.stdout.buffer.slice(result.stdout.byteOffset,result.stdout.byteOffset+result.stdout.length));
}
const unseen=process.argv.includes('--validation');
const drift=process.argv.includes('--drift');
const challenge=process.argv.includes('--challenge');
const extra=challenge||unseen||process.argv.includes('--extra');
const paths=challenge?[
  [[337,.42],[598,-.16],[1547,.14]],
  [[3219,.29],[4518,.21],[5187,-.11]],
  [[6403,.4],[6682,-.23],[8437,.13],[9132,.06]]
]:unseen?[
  [[521,.35],[844,.19],[1681,.14]],
  [[2603,.44],[3132,-.22],[5451,.13]],
  [[8015,.38],[8454,.18],[9862,-.10]]
]:extra?[
  [[1267,.44],[1752,.21],[3129,-.09]],
  [[4031,.32],[4788,.19],[6019,.14]],
  [[7129,.31],[7267,-.22],[9121,.12]]
]:[
  [[96,.55]],
  [[1760,.48],[2480,.22],[4000,.09]],
  [[8962,.48],[9153,.25],[9697,.09]]
];
const overlap=process.argv.includes('--overlap');
function recordings(){
  // Use the same three human voices as the fixed overlap replay.
  const result=spawnSync('python',['-c',`
import runpy,sys
data=runpy.run_path('scripts/check-stream-overlap.py')
for i in ${overlap?"(2,6,10)":"(0,4,8)"}:
    sys.stdout.buffer.write(data['cases'][i][2].astype('<f4').tobytes())
`]);
  assert.equal(result.status,0,result.stderr?.toString());
  assert.equal(result.stdout.length,3*48000*4);
  const raw=new Float32Array(result.stdout.buffer.slice(result.stdout.byteOffset,result.stdout.byteOffset+result.stdout.length));
  return [0,1,2].map(i=>raw.slice(i*48000+(overlap?4000:6400),(i+1)*48000));
}
const recorded=overlap||process.argv.includes('--recorded');
const stops=recorded?recordings():['David','Zira'].map(name=>{
  const pcm=read('work/relay-speech/'+name+'-7.wav');
  const peak=pcm.reduce((max,v)=>Math.max(max,Math.abs(v)),0);
  assert.ok(peak>0);
  return pcm.slice(pcm.findIndex(v=>Math.abs(v)>=peak*.05)).map(v=>.55*v/peak);
});
const errors=[],hits=[],cost=[];
let beforeStop=0;
let controls=0;
for(const clip of ['app','blocked','clear','person','status','vacant']){
  const reference=read('src/forge-app/resources/relay/audio/'+clip+'.mp3');
  for(const [path,taps] of paths.entries()){
    const start=challenge?17600:unseen?14400:extra?12800:16000;
    assert.ok(reference.length>start+8000);
    for(const [voice,stop] of [null,...stops].entries()){
      const f=setup({reference});
      f.ui('consent').checked=true;
      await f.ui('start').onclick();
      f.receive({clip});
      await flush();
      assert.deepEqual(f.actions,['start']);
      let paused=null;
      let seed=107;
      for(let pos=0;pos+320<=reference.length;pos+=320){
        const frame=Int16Array.from({length:320},(_,j)=>{
          const t=pos+j;
          let value=stop?.[t-start]||0;
          if(extra){
            seed=(Math.imul(1664525,seed)+1013904223)>>>0;
            value+=.002*(seed/2147483648-1);
          }
          if(drift){
            // Independent speaker and microphone clocks plus soft saturation.
            const playback=t*(1+[80,-120,150][path]/1e6);
            let echo=0;
            for(const [delay,gain] of taps){
              const sample=playback-delay;
              const k=Math.floor(sample),frac=sample-k;
              echo+=gain*((1-frac)*(reference[k]||0)+frac*(reference[k+1]||0));
            }
            value+=Math.tanh(echo*1.8)/1.8;
          }else for(const [delay,gain] of taps)value+=gain*(reference[t-delay]||0);
          return Math.round(32767*Math.max(-1,Math.min(1,value)));
        });
        f.advance(.02);
        const before=performance.now();
        f.frame(frame);
        cost.push(performance.now()-before);
        if(f.actions.includes('stop')){paused=pos+320;break;}
      }
      const ms=paused===null?null:(paused-start)/16;
      if(process.argv.includes('--trace')){
        console.log(JSON.stringify({clip,path,voice,start,paused,ms}));
      }
      // Yes leads Stop by 150 ms. An early hold yields to the first
      // voice but cannot be evidence that Stop was recognized.
      if(overlap && stop && ms!==null && ms<=150)beforeStop++;
      if(!stop)controls++;
      if(!stop?paused!==null:ms===null||ms<=0||ms>500)errors.push({clip,path,voice,ms});
      else if(stop)hits.push(ms);
    }
  }
}
cost.sort((a,b)=>a-b);
console.log({drift,overlap,beforeStop,controls,stops:hits.length,maxPauseMs:Math.max(...hits),
  ...(overlap?{maxFromStopMs:Math.max(...hits)-150}:{}),
  frames:cost.length,overruns:cost.filter(ms=>ms>20).length,
  frameP95:cost[Math.ceil(cost.length*.95)-1],frameMax:cost.at(-1),errors});
assert.equal(controls,18);
assert.equal(errors.length,0);
assert.equal(hits.length,controls*stops.length);
