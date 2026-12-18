// The production browser desk with simulated Web Audio and local transport.
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const code=readFileSync(new URL('./desk/desk.js',import.meta.url),'utf8');

export function setup({aec=true,pending,reference,onPacket}={}){
  const elements={},packets=[],constraints=[],actions=[];
  let socket,worklet,clock,stops=0;
  const track={enabled:true,stop(){stops++;},getSettings:()=>({echoCancellation:aec})};
  const stream={getAudioTracks:()=>[track],getTracks:()=>[track]};
  const ui=id=>elements[id]??={files:[],children:[],append(){},appendChild:e=>e,
    prepend(item){this.children.unshift(item);},
    get lastChild(){return {remove:()=>this.children.pop()};}};
  const match=vm.runInNewContext(code+'\nmatchesPlayback',{
    document:{getElementById:ui,querySelector:()=>({content:'test'}),createElement:()=>({style:{},append(){}}),createTextNode:t=>t},
    location:{host:'localhost'},window:{addEventListener(){}},setInterval(){},clearInterval(){},
    WebSocket:class{constructor(){socket=this;}readyState=1;send(b){if(onPacket)onPacket(b);else packets.push(b);}close(){}},
    fetch:async()=>({arrayBuffer:async()=>new ArrayBuffer(8)}),
    AudioContext:class{constructor(){clock=this;}currentTime=1;resume(){} close(){} audioWorklet={addModule(){}};createMediaStreamSource(){return {connect(){}};}
      decodeAudioData(){return reference?{sampleRate:16000,getChannelData:()=>reference}:{};}
      createBufferSource(){return {connect(){},start(){actions.push('start');},stop(){actions.push('stop');}};}},
    AudioWorkletNode:class{constructor(){worklet=this;}port={};connect(){}disconnect(){}},
    navigator:{mediaDevices:{async getUserMedia(options){constraints.push(options);await pending;return stream;}}}
  });
  const receive=event=>socket.onmessage({data:JSON.stringify(event)});
  receive({ready:true});
  return {ui,packets,track,constraints,actions,receive,match,get stops(){return stops;},
    advance(seconds){clock.currentTime+=seconds;},
    frame(samples=new Int16Array(320).fill(12345)){worklet.port.onmessage({data:samples.buffer});}};
}
