import { build } from 'esbuild';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const base=fileURLToPath(new URL('..',import.meta.url));
const demo=process.argv.includes('--demo');
const dir=base+(demo?'../../outputs/relay-room':'resources/relay');
mkdirSync(dir,{recursive:true});
if(demo)for(const name of ['index.html','room.css']){
  copyFileSync(base+'resources/relay/'+name,dir+'/'+name);
}
const result=await build({absWorkingDir:base,entryPoints:['src/live/'+(demo?'demo':'forge')+'.js'],
  platform:'browser',bundle:true,format:'iife',target:'es2022',minify:true,legalComments:'inline',
  define:{'process.env.NODE_ENV':'"production"'},write:false,charset:'utf8'});
const out=dir+'/room.js';
const js='/*! Vivic Live · EC Studio / Vivic Live Contributors · Apache-2.0. See LICENSE. */\n'+result.outputFiles[0].text;
copyFileSync(base+'src/vivic/LICENSE',dir+'/LICENSE');
if(process.argv.includes('--check')){
  if(readFileSync(out,'utf8').replace(/\r\n/g,'\n')!==js)throw Error('Rebuild with node scripts/build-meeting.mjs');
}else writeFileSync(out,js);

if(demo){
  // Ship the same simulated adapters and UI in a file that also works on file://.
  const read=name=>readFileSync(dir+'/'+name,'utf8').replace(/\r\n?/g,'\n');
  const css=read('room.css')+'\n.controls,#privacy,#install{display:none!important}';
  const script=js.replace(/\r\n?/g,'\n').replace(/<\/script/gi,'<\\/script');
  const hash=value=>"'sha256-"+createHash('sha256').update(value).digest('base64')+"'";
  const policy="default-src 'none'; base-uri 'none'; form-action 'none'; style-src "+hash(css)+"; script-src "+hash(script);
  const assets='<link rel="stylesheet" href="./room.css"><script defer src="./room.js"></script>';
  const page=read('index.html');
  if(!page.includes(assets)||!page.includes('</body>'))throw Error('Unexpected room template');
  const html=page.replace(assets,()=>`<meta http-equiv="Content-Security-Policy" content="${policy}"><style>${css}</style>`)
    .replaceAll('Connecting to Jira…','Loading offline example…')
    .replace('</body>',()=>`<script>${script}</script></body>`);
  const license=read('LICENSE').replaceAll('&','&amp;').replaceAll('<','&lt;');
  writeFileSync(dir+'/VIVIC-Relay.html',html.replace('</body>',()=>`<details><summary>Vivic Live · Apache 2.0 license</summary><pre>${license}</pre></details></body>`));
}
