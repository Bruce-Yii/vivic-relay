import summaries from './summaries.json' with {type:'json'};
import {duringPlayback} from './dialogue.js';
export function speechBlocked(doc) {
  const policy=doc.permissionsPolicy ?? doc.featurePolicy;
  const known=policy?.features?.() ?? [];
  return ['microphone','on-device-speech-recognition'].some(name=>
    known.includes(name) && policy.allowsFeature(name)===false);
}
// No cloud fallback. Browser or iframe policy may deny on-device recognition.
export function localVoice(host, { onFinal, onPartial, onStatus, onUnfinished, onPlayback }) {
  let recognition, generation = 0, speaking = '', speechId = 0;
  let started=false, clip=null;
  let tail='', until=0, unfinished=false, boundary=0;
  function remember() {
    if(speaking && started){
      tail=speaking.slice(Math.max(0,boundary-95),boundary?boundary+25:120);
      until=Date.now()+1500;
    }
    speaking='';
    started=false;
  }
  const stopAudio = () => {
    const active=!!speaking;
    const audible=started;
    remember();
    speechId++;
    if (active) {
      if(clip){clip.pause();clip=null;}
      else host.speechSynthesis?.cancel();
      onPlayback?.(audible?'cancelled':'withdrawn');
    }
    return audible;
  };
  function stop(message = '') {
    generation++;
    const active = recognition;
    recognition = null;
    try { active?.abort(); } catch { /* Already closed. */ }
    stopAudio();
    tail='';until=0;
    if(unfinished)onUnfinished?.();
    unfinished=false;
    onPartial('');
    onStatus('off', message);
  }
  async function start(lang) {
    stop();
    const token = generation;
    const Recognition = host.SpeechRecognition || host.webkitSpeechRecognition;
    const fallback = 'On-device speech is unavailable for this language or site. Type a turn below.';
    onStatus('checking', '');
    try {
      if (!Recognition?.available) return stop(fallback);
      const engine = new Recognition();
      if (!('processLocally' in engine)) return stop(fallback);
      engine.processLocally = true;
      if (engine.processLocally !== true) return stop(fallback);
      const status = await Recognition.available({ langs:[lang], processLocally:true });
      if (token !== generation) return;
      if (status === 'downloadable' && Recognition.install) {
        onStatus('pack','This language needs a local speech pack. Install it or continue by typing.');
        return;
      }
      if (status !== 'available') return stop(fallback);
      recognition = engine;
      engine.lang = lang;
      engine.continuous = true;
      engine.interimResults = true;
      const valid = () => token === generation && recognition === engine;
      let last = -1;
      const interruptions=new Set();
      engine.onstart = () => { if(valid()) onStatus('listening',''); };
      engine.onerror = e => {
        if (valid()) stop(e.error === 'not-allowed' ? 'Microphone access denied. You can still type.' : fallback);
      };
      engine.onend = () => { if (valid()) stop('Listening ended. Restart to capture more.'); };
      engine.onresult = e => {
        if (!valid()) return;
        let interim = '';
        for (let i=e.resultIndex; i<e.results.length; i++) {
          const item = e.results[i], text = item[0].transcript.trim();
          if (i <= last) continue;
          if (item.isFinal) last = i;
          const decision=duringPlayback(text,speaking || (Date.now()<until?tail:''),item.isFinal);
          const interrupted=item.isFinal && interruptions.delete(i);
          if(decision==='echo'){
            // A partial already took the floor. Similarity to our audio
            // cannot establish that the speaker confirmed the old plan.
            if(interrupted)onUnfinished?.();
            continue;
          }
          if(decision==='stop' && speaking){
            if(!item.isFinal)interruptions.add(i);
            stopAudio();
          }
          if (!item.isFinal) { interim += text; continue; }
          if (text) onFinal(text, speaking);
          if (!valid()) return;
        }
        unfinished=!!interim || interruptions.size>0;
        onPartial(interim);
      };
      engine.start();
    } catch {
      if (token === generation) stop(fallback);
    }
  }
  async function install(lang) {
    stop();
    const token = generation;
    const Recognition = host.SpeechRecognition || host.webkitSpeechRecognition;
    onStatus('installing','Downloading the speech pack. Your microphone stays off.');
    try {
      const ok = await Recognition.install({langs:[lang],processLocally:true});
      if (token === generation) stop(ok ? 'Language installed. Start listening when ready.' : 'Installation declined. You can still type.');
    } catch {
      if (token === generation) stop('The browser could not install this language. You can still type.');
    }
  }
  function read(text, lang, summary) {
    stopAudio();
    const synth = host.speechSynthesis;
    const voice = synth?.getVoices().find(v => v.localService && v.lang.split('-')[0] === lang.split('-')[0]);
    if(!Object.hasOwn(summaries,summary))summary=null;
    const native=voice && host.SpeechSynthesisUtterance;
    if(!native && !(summary && host.Audio))return false;
    speaking = text;
    boundary=0;
    const id = speechId;
    const finish=phase=>{ if(id===speechId){speechId++;clip=null;remember();onPlayback?.(phase);} };
    function fallback(){
      if(id!==speechId || clip)return;
      if(started || !summary || !host.Audio){finish('failed');return;}
      // The fallback clip omits the private issue details in the native answer.
      // Match recognition against what the speaker is actually playing.
      speaking=summaries[summary];
      boundary=0;
      const audio=clip=new host.Audio('./audio/'+summary+'.mp3');
      audio.onplaying=()=>{if(id===speechId){started=true;onPlayback?.('summary');}};
      audio.onended=()=>finish(started?'finished':'failed');
      audio.onerror=()=>finish('failed');
      audio.play().catch(()=>finish('failed'));
    }
    if(!native){fallback();return true;}
    const utterance = new host.SpeechSynthesisUtterance(text);
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.onboundary=e=>{if(id===speechId && Number.isInteger(e.charIndex))boundary=e.charIndex;};
    utterance.onstart = () => { if(id===speechId && !clip){started=true;onPlayback?.('speaking');} };
    utterance.onerror = fallback;
    utterance.onend = () => {
      if(id!==speechId || clip)return;
      if(!started){fallback();return;}
      boundary=text.length;
      finish('finished');
    };
    try{synth.speak(utterance);}catch{fallback();}
    return true;
  }
  return { start, stop, read, stopAudio, install };
}
