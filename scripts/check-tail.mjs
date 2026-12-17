import {openDesk} from './vivic-desk.mjs';
import {spawn,execFileSync} from 'node:child_process';
if(!process.argv.includes('--consent'))throw Error('explicit consent required');
const testClip=execFileSync('ffmpeg',['-loglevel','error','-i','src/forge-app/resources/relay/audio/app.mp3','-f','lavfi','-i','aevalsrc=0.075*sin(2*PI*(600*(t-0.02*floor(50*t))+110000*(t-0.02*floor(50*t))^2)):s=48000:d=5','-filter_complex','[0:a]volume=0.6[v];[v][1:a]amix=inputs=2:normalize=0','-f','mp3','pipe:1']);
let count=0,proc;
let take=0;
const testSilent=execFileSync('ffmpeg',['-loglevel','error','-f','lavfi','-i','anullsrc=r=48000:cl=mono','-t','4','-f','mp3','pipe:1']);
const desk=await openDesk({async ping(){}},{testClip,testSilent,onAudio:(s,t)=>{
  const phase=s.split(' ')[1];
  if(phase==='playing')take++;
  if(!proc || proc.stdin.writableEnded)return;
  proc.stdin.write((phase==='playing' && take>1?'native':phase)+' '+t+'\n');
}});
for await(const data of desk.input){
  if(!proc){
    proc=spawn('python',['-u','scripts/measure-tail.py','--consent'],{stdio:['pipe','inherit','inherit'],windowsHide:true});
    proc.stdin.on('error',()=>{});
  }
  for(let i=0;i<data.length;i+=640){
    count++;
    if([100,250,400].includes(count))desk.notify({clip:count===100?'app':'status'});
    if([234,384,534].includes(count))desk.notify({cancel:true});
    if(count===536)proc.stdin.end();
  }
}
proc?.stdin.end();
