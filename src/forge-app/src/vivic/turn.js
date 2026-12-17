// Vivic Live · Copyright 2026 EC Studio / Vivic Live Contributors. Apache-2.0, see LICENSE.
// Generated from tests/fixtures/vivic-turn.ts via node scripts/compile-turn.mjs.
const STOP = /^(停|停下|停一下|停止|别说了|别念了|闭嘴|安静|打住|慢着|等一下|等等|等会|先等|先别|先停|暂停|不对|不是|错了|shut up|stop|quiet|enough|hold on|pause|wait)/i;
const BACKCHANNEL = /^(嗯+|嗯嗯|哦+|噢+|啊+|呃+|额+|好+|好的|行|对+|对对|是+|是的|没错|明白|了解|知道了|ok|okay|yes|yeah|uh huh|mm+|hmm+|right|sure|got it)$/i;
const PUNCT = /[\s\p{P}\p{S}]/gu;
const normalize = (text) => text.toLowerCase().replace(PUNCT, "");
function isBackchannel(text) {
  const t = normalize(text);
  return !!t && BACKCHANNEL.test(t);
}
function isStopWord(text) {
  return STOP.test(normalize(text));
}
function bigrams(s) {
  const out = /* @__PURE__ */ new Set();
  for (let i = 0; i < s.length - 1; i++) out.add(s.slice(i, i + 2));
  return out;
}
function looksLikeSelfEcho(transcript, spoken) {
  if (!spoken) return false;
  const heard = normalize(transcript);
  const said = normalize(spoken);
  if (heard.length < 2 || said.length < 2) return false;
  if (said.includes(heard)) return true;
  if (heard.length < 3) return false;
  const a = bigrams(heard), b = bigrams(said);
  let hit = 0;
  for (const g of a) if (b.has(g)) hit++;
  return a.size > 0 && hit / a.size >= 0.6;
}
function bargeIn(text, recent, final, minChars = 2) {
  const t = normalize(text);
  if (!t) return final ? "ignore" : "wait";
  const echoed = !!recent && normalize(recent).includes(t);
  if (isStopWord(text) && !echoed) return "interrupt";
  if (looksLikeSelfEcho(text, recent)) return "ignore";
  if (isBackchannel(text)) return final ? "ignore" : "wait";
  if (t.length >= minChars) return "interrupt";
  return final ? "ignore" : "wait";
}
export {
  bargeIn,
  isBackchannel,
  isStopWord,
  looksLikeSelfEcho,
  normalize
};
