import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { ReviewError } from './review-state.mjs';
import { createHash } from 'node:crypto';
import { photo } from './review-api.mjs';
import { findFoodDetails } from './public/food-details.mjs';

let worker;
const pending = [];
function shutdown(child) {
  if (worker !== child) return;
  worker = undefined;
  child.kill();
  for (const task of pending.splice(0)) {
    clearTimeout(task.timer);
    task.reject(new ReviewError(503,'Local dish recognition unavailable.'));
  }
}

export function stopDishWorker() {
  if (worker) shutdown(worker);
}

function start() {
  if (worker) return worker;
  const child = spawn(process.env.AS_ADVERTISED_PYTHON || 'python', ['-u','scripts/dish_model.py'],
    { windowsHide:true, stdio:['pipe','pipe','ignore'], cwd:import.meta.dirname });
  worker = child;
  child.once('error',()=>shutdown(child));
  child.once('exit',()=>shutdown(child));
  child.stdin.on('error',()=>shutdown(child));
  createInterface({input:child.stdout}).on('line', line=>{
    if (worker !== child || !pending.length) return;
    let data;
    try { data=JSON.parse(line); } catch { return; }
    const task=pending.shift();
    clearTimeout(task.timer);
    if ([2,4].includes(data.views?.length) || Array.isArray(data.choices)) task.resolve(data);
    else task.reject(new ReviewError(422,'Cannot read these photos.'));
  });
  return child;
}

function matchDish(input) {
  if (input.warmup === true) { start(); return {starting:true}; }
  const {name,images,sides}=input;
  if (typeof name !== 'string' || !name.trim() || name.length>90 || !Array.isArray(sides) ||
      sides.length>5 || !sides.every(s=>typeof s==='string'&& s.length<=60) ||
      !Array.isArray(images) || images.length!==4 ||
      !images.every(s=>typeof s==='string'&& s.length<=11000000 && /^\/9j\/[A-Za-z0-9+/=]+$/.test(s)))
    throw new ReviewError(400,'Expected a dish name and four photos.');
  return send({name,images,sides});
}
function send(request){
  if (pending.length>=6) throw new ReviewError(429,'Dish recognition is busy.');
  const child=start();
  return new Promise((resolve,reject)=>{
    pending.push({resolve,reject,timer:setTimeout(()=>shutdown(child),120000)});
    child.stdin.write(JSON.stringify(request)+'\n');
  });
}

const ingredients=new Map();
const thumbnails=new WeakMap();
const burgerScores=new WeakMap();
export const burgerHints=items=>burgerScores.get(items);
const foodScenes=new WeakSet();
export const hasFoodScene=items=>foodScenes.has(items);
export const thumbOf=items=>thumbnails.get(items);
export async function inventory(input){
  const bytes=photo(input).bytes;
  if(bytes.length>8000000)throw new ReviewError(413,'Choose a smaller photo.');
  const hash=createHash('sha256').update(bytes).digest('hex');
  if(ingredients.has(hash))return ingredients.get(hash);
  const job=send({inventory:bytes.toString('base64')}).then(({width,height,rgba,choices,thumb,foodScene,burger})=>{
    const {bowls,peas}=findFoodDetails({width,height,data:Buffer.from(rgba,'base64')});
    const items=[];
    for(const color of ['Green','Red']){
      const boxes=bowls.filter(b=>b.color===color).map(b=>b.box);
      if(boxes.length)items.push({label:color+' sauce bowl',boxes,count:boxes.length});
    }
    if(peas.length>=3)items.push({label:'Possible peas',boxes:peas.slice(0,6),spots:peas.length});
    // Require whole-image evidence for entire dishes, which often resemble
    // other foods in a small crop.
    const dishes=['Dosa','Pizza','Burger','Sandwich','Idli','Samosa'];
    const selected=choices.filter(c=>{
      // A drink in the background may appear in only one crop.
      if(c.label==='Milkshake')return c.peak>=.238&&c.lead>=-.008&&c.second>=.19;
      if(c.label==='Burger'&&c.peak>=.25&&c.second>=.23&&c.lead>=-.01)return true;
      return c.peak>=.235&&c.lead>=-.017&&(c.second>=.225||c.whole>=.215)
        &&(!dishes.includes(c.label)||c.whole>=.23);
    }).slice(0,6);
    const result=[...items,...selected.map(c=>({label:c.label,boxes:[]}))];
    thumbnails.set(result,thumb);
    if(burger&&selected.some(i=>i.label==='Burger'))burgerScores.set(result,burger);
    if(foodScene)foodScenes.add(result);
    return result;
  });
  if(ingredients.size>=32)ingredients.delete(ingredients.keys().next().value);
  ingredients.set(hash,job);
  try{return await job}catch(error){ingredients.delete(hash);throw error}
}

export async function compareInventory(input){
  if(!Array.isArray(input.views)||input.views.length!==3)throw new ReviewError(400,'Add three serving photos.');
  const menu=await inventory(input.photo);
  const references=[];
  for(const view of input.views)references.push(await inventory(view?.photo));
  return menu.map(item=>{
    const seen=references.flatMap((items,i)=>{
      const other=items.find(o=>o.label===item.label);
      return other && (!item.count||other.count>=item.count) ? [i] : [];
    });
    return {...item,seen};
  });
}

export function conflictsWithDish(view){
  // A different angle is normal. Look for a competing category as well.
  return view.displayOnly>.055 || view.nameScore<.12 ||
    (view.similarity<.55 && view.alternative-view.nameScore>.035) ||
    (view.similarity<.41 && view.nameScore<.18);
}
export async function checkReplacement(menu,proposed,name){
  const images=[menu,proposed].map(p=>photo(p).bytes.toString('base64'));
  const {views}=await send({name,images,sides:[]});
  if(conflictsWithDish(views[1]))
    throw new ReviewError(422,'This looks like a different dish. Choose a clearer photo of the listed meal.');
}

export async function comparePacking(menu,packed,name){
  const images=[menu,packed].map(p=>photo(p).bytes.toString('base64'));
  const {views}=await send({name,images,sides:[]});
  const view=views[1];
  if(view.displayOnly>.025||(view.similarity<.40&&view.nameScore<.16))
    throw new ReviewError(422,'Show the full meal in the frame. The display alone cannot show what you packed.');
  const expected=await inventory(menu);
  const observed=await inventory(packed);
  return {expected,observed};
}

const recent=new Map();
export async function inspectPhotos(input) {
  if(input.action==='recognize'&&input.warmup===true)return matchDish({warmup:true});
  if(!Array.isArray(input.views)||input.views.length!==3)throw new ReviewError(400,'Three serving photos are required.');
  const name=String(input.name??'').trim();
  const sides=String(input.description??'').split(',').map(x=>x.trim().slice(0,60)).filter(Boolean).slice(0,5);
  const key=createHash('sha256').update(JSON.stringify([name,sides]));
  const images=[input.photo,...input.views.map(v=>v?.photo)].map(p=>{
    const bytes=photo(p).bytes;
    key.update(createHash('sha256').update(bytes).digest());
    return bytes.toString('base64');
  });
  const id=key.digest('hex');
  if(recent.has(id))return recent.get(id);
  const result=await matchDish({name,sides,images});
  if(recent.size>=24)recent.delete(recent.keys().next().value);
  recent.set(id,result);
  return result;
}
