import {createServer} from 'node:http';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFileSync} from 'node:fs';
import {once} from 'node:events';
import {PassThrough} from 'node:stream';
const {WebSocketServer}=createRequire(new URL('../work/vivic-live/ae2f295f2/package.json',import.meta.url))('ws');

export async function openDesk(sender,{testClip,testSilent,onAudio}={}){
  const token=randomBytes(24).toString('hex');
  const input=new PassThrough();
  const files=new Map(['index.html','desk.css','desk.js','mic.js'].map(name=>[
    '/'+name,readFileSync(new URL('./desk/'+name,import.meta.url),'utf8')]));
  let host,client,heartbeat,ended=false;
  for(const clip of ['app','person','vacant','blocked','clear','status']){
    const name='/audio/'+clip+'.mp3';
    files.set(name,readFileSync(new URL('../src/forge-app/resources/relay'+name,import.meta.url)));
  }
  if(testClip)files.set('/audio/app.mp3',testClip);
  if(testSilent)files.set('/audio/status.mp3',testSilent);
  if(testClip){
    files.set('/index.html',files.get('/index.html')
      .replace('Meeting desk','Acoustic test · Starts 12 s of measurement on replay')
      .replace('id="start"','hidden id="start"'));
    files.set('/desk.js',files.get('/desk.js')
      .replace('Jira connected','Test ready · No Jira connection')
      .replace('Replay sends commands to the paired Jira issue. The microphone stays off.',
        'Start replay activates the measurement microphone for 12 seconds. No recording is kept.')
      .replace('Audio replay · Microphone off','External acoustic measurement in progress'));
  }
  const http=createServer((req,res)=>{
    const name=req.url==='/'?'/index.html':req.url;
    if(req.headers.host!==host||req.method!=='GET'||!files.has(name))return res.writeHead(404).end();
    const audio=name.endsWith('.mp3');
    res.writeHead(200,{'Cache-Control':'no-store','Content-Type':audio?'audio/mpeg':name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html; charset=utf-8',
      'Content-Security-Policy':"default-src 'self'; connect-src 'self' ws://"+host+"; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
      'Referrer-Policy':'no-referrer'});
    res.end(audio?files.get(name):files.get(name).replace('DESK_NONCE',token));
  });
  const wss=new WebSocketServer({noServer:true,maxPayload:640,perMessageDeflate:false});
  http.on('upgrade',(req,socket,head)=>{
    if(ended||client||req.headers.host!==host||req.headers.origin!=='http://'+host||req.url!=='/'+token)
      return socket.destroy();
    wss.handleUpgrade(req,socket,head,ws=>{
      client=ws;
      ws.on('error',()=>end('Audio connection failed'));
      ws.on('close',()=>end('Window closed'));
      ws.on('message',(frame,binary)=>{
        if(ended)return;
        if(!binary){
          if(frame.toString()==='end')end('Meeting ended');
          if(/^audio (?:playing|paused|resumed|manual-resume|cancelled|ended|held|failed) \d{1,6}$/.test(frame.toString())){
            onAudio?.(frame.toString(),Date.now());
            console.error('Desk',Date.now(),frame.toString());
          }
          return;
        }
        if(frame.length!==640||!input.write(frame))end('Audio backlog. Restart the session.');
      });
      heartbeat=setInterval(check,6000);
      void check();
    });
  });
  let testing=false;
  async function check(){
    if(testing||ended)return;
    testing=true;
    try{await sender.ping();notify({ready:true});}
    catch{end('Jira disconnected. Microphone stopped.');}
    finally{testing=false;}
  }
  const timer=setTimeout(()=>end('Session time limit reached'),540000);
  function notify(value){if(client?.readyState===1)client.send(JSON.stringify(value));}
  function end(reason){
    if(ended)return;
    ended=true;
    clearInterval(heartbeat);clearTimeout(timer);
    notify({ended:reason});
    client?.close();
    http.close();wss.close();input.end();
  }
  http.listen(0,'127.0.0.1');
  await once(http,'listening');
  host='127.0.0.1:'+http.address().port;
  console.error('Vivic Live desk http://'+host+'/  Open in a separate window. Keep Jira visible.');
  return {input,notify,end,get ended(){return ended;}};
}
