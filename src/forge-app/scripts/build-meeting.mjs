import { build } from 'esbuild';
import {readFileSync,writeFileSync,mkdirSync,copyFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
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
