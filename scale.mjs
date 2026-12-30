import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { photo } from './review-api.mjs';
import { ReviewError } from './review-state.mjs';

// Local inference populates this bounded cache with readings, small grayscale
// signatures for replay checks, and numeric menu text. No original photos.
const scans=new Map(), active=new Map();
const unavailable=()=>new ReviewError(503,'Photo reader unavailable. Check the local OCR setup and try again.');
function recognize(bytes,menu){
  return new Promise((resolve,reject)=>{
    const child=spawn(process.env.AS_ADVERTISED_PYTHON||'python',['-B','scripts/scale_reader.py',...(menu?['--menu']:[])],
      {windowsHide:true,cwd:import.meta.dirname,stdio:['pipe','pipe','ignore']});
    let output='';
    const timeout=setTimeout(()=>{child.kill();reject(unavailable())},45000);
    child.on('error',()=>{clearTimeout(timeout);reject(unavailable())});
    child.stdin.on('error',()=>reject(unavailable()));
    child.stdout.setEncoding('utf8').on('data',data=>{output+=data});
    child.on('close',code=>{
      clearTimeout(timeout);
      try{
        if(code!==0)throw Error();
        const value=JSON.parse(output);
        if(value.error)return reject(new ReviewError(422,value.error));
        if(menu){
          if(!Array.isArray(value.texts)||!value.texts.every(t=>typeof t==='string'))throw Error();
          return resolve(value);
        }
        if(!Number.isInteger(value.grams)||value.grams<0||value.grams>60000||
          Buffer.from(value.scene,'base64').length!==1024||
          ![2,3].includes(value.passes)||value.box.length!==4||
          !value.box.every(x=>Number.isFinite(x)&&x>=0&&x<=1))throw Error();
        resolve(value);
      }catch{reject(unavailable())}
    });
    child.stdin.end(bytes);
  });
}
export function scanFor(hash){
  const cached=scans.get(hash);
  if(cached?.until>Date.now())return cached.value;
  scans.delete(hash);
  return null;
}
export async function scanScale(input,menu=false){
  const {bytes}=photo(input);
  if(bytes.length>8000000)throw new ReviewError(413,'Scale photo must be under 8 MB.');
  const hash=(menu?'menu:':'')+createHash('sha256').update(bytes).digest('hex');
  const hit=scanFor(hash);
  if(hit)return hit;
  if(active.has(hash))return active.get(hash);
  if(active.size>=2)throw new ReviewError(429,'Scale reader busy. Try again shortly.');
  const task=recognize(bytes,menu).then(value=>{
    if(scans.size>=48)scans.delete(scans.keys().next().value);
    scans.set(hash,{value,until:Date.now()+1800000});
    return value;
  }).finally(()=>active.delete(hash));
  active.set(hash,task);
  return task;
}

export function readingForDisplay({scene,...visible}){return visible}

// Reject near-identical photographs even if the file was re-saved. For the
// empty/filled pair, ignore the digits so changing just the reading fails.
export function sameScene(a,b,maskDisplay=false){
  const x=Buffer.from(a.scene,'base64'),y=Buffer.from(b.scene,'base64');
  const covers=([l,t,w,h],u,v)=>u>=l-.055&&u<=l+w+.055&&v>=t-.055&&v<=t+h+.055;
  let count=0,total=0,changes=0;
  for(let i=0;i<x.length;i++){
    const u=(i%32+.5)/32,v=(Math.floor(i/32)+.5)/32;
    if(maskDisplay&&(covers(a.box,u,v)||covers(b.box,u,v)))continue;
    const d=Math.abs(x[i]-y[i]);
    count++;total+=d;if(d>16)changes++;
  }
  return count<115 || (total/count<3 && changes/count<.013);
}
export function checkPair(empty,full){
  if(full.grams<=empty.grams)throw new ReviewError(422,'The filled reading must exceed the empty reading. Check the order of the photos.');
  if(sameScene(empty,full,true))
    throw new ReviewError(422,'Only the display appears to change. Show the whole container empty and then filled with the food.');
}
