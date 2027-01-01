import { randomInt,randomUUID } from 'node:crypto';
import { ReviewError } from './review-state.mjs';

const minute=60000;
const requireOK=(ok,message,status=400)=>{if(!ok)throw new ReviewError(status,message)};

export function sampling(recent,concerns){
  const failures=recent.filter(r=>['short','missed','review'].includes(r.state)).length;
  if(failures>=2||concerns>=3)return {percent:40,reason:'Recheck the listing',recheck:true};
  if(failures||concerns)return {percent:20,reason:'Recent concerns'};
  if(recent.length>=5)return {percent:2,reason:'Five recent checks without flags'};
  return {percent:5,reason:'Routine sampling'};
}

export function packingLedger(db,{clock,deliveries,connected,orderCode,draw=()=>randomInt(100)}){
  db.exec(`CREATE TABLE IF NOT EXISTS packing(
    id TEXT PRIMARY KEY, dish TEXT REFERENCES dishes, listing TEXT REFERENCES listings,
    code TEXT NOT NULL, source TEXT NOT NULL, started INTEGER, due INTEGER,
    selected INTEGER, reason TEXT, photo TEXT UNIQUE REFERENCES photos, result TEXT,
    UNIQUE(dish,code,source));
    CREATE INDEX IF NOT EXISTS packing_dish ON packing(dish,listing,started);`);
  const get=(sql,...args)=>db.prepare(sql).get(...args);
  const source=connected?'platform':'local';
  function read(row){
    const result=row.result?JSON.parse(row.result):null;
    const state=result?.state??(!row.selected?'skip':clock()>row.due?'missed':'pending');
    return {...row,state,result,grams:state==='pending'?pending(row.id).grams:result?.expected};
  }
  function summary(dish,listing){
    const rows=db.prepare('SELECT * FROM packing WHERE dish=? AND source=? ORDER BY started DESC,rowid DESC').all(dish,source).map(read);
    const checks=rows.filter(r=>r.selected);
    const recent=checks.filter(r=>r.listing===listing&&r.state!=='pending').slice(0,5);
    const policy=sampling(recent,deliveries.recentConcerns(dish));
    return {source,total:rows.length,sampled:checks.length,policy,
      flagged:checks.filter(r=>['short','missed','review'].includes(r.state)).length,
      pending:checks.filter(r=>r.state==='pending'),history:checks.filter(r=>r.state!=='pending').slice(0,5)};
  }
  function start(input,signed=false){
    requireOK(signed===connected,'Packing must start through the connected provider.',403);
    const {dish,listing}=input;
    const code=orderCode(input.code);
    const prior=get('SELECT * FROM packing WHERE dish=? AND code=? AND source=?',dish,code,source);
    if(prior){
      requireOK(prior.listing===listing,'Order already belongs to a different listing version.',409);
      return read(prior);
    }
    const current=get('SELECT * FROM listings WHERE dish=? ORDER BY version DESC LIMIT 1',dish);
    requireOK(current&&current.id===listing,'Open the current listing before packing.',409);
    const now=clock();
    if(signed)requireOK(input.type==='as-advertised.packing.v1'&&input.photo===current.photo&&
      Number.isSafeInteger(input.ordered)&&input.ordered>=Math.max(Date.parse(current.created),now-60*minute)&&input.ordered<=now,
      'Packing request must refer to a recent order and the correct photo.');
    const {policy}=summary(dish,listing);
    const first=!get('SELECT 1 FROM packing WHERE listing=? AND source=?',listing,source);
    const selected=first||draw()<policy.percent;
    const id=randomUUID();
    db.prepare('INSERT INTO packing VALUES(?,?,?,?,?,?,?,?,?,NULL,NULL)').run(id,dish,listing,code,source,now,
      now+15*minute,Number(selected),first?'First order for this photo':policy.reason);
    return read(get('SELECT * FROM packing WHERE id=?',id));
  }
  function pending(id){
    const row=get('SELECT * FROM packing WHERE id=? AND source=?',id,source);
    requireOK(row&&row.selected&&!row.result&&clock()<=row.due,'This check is closed or expired. Refresh the merchant page.',409);
    const item=get(`SELECT l.photo,d.name,i.details,c.items FROM listings l JOIN dishes d ON d.id=l.dish
      LEFT JOIN inspections i ON i.listing=l.id LEFT JOIN declarations c ON c.listing=l.id WHERE l.id=?`,row.listing);
    const inspection=JSON.parse(item.details??'null');
    const grams=inspection?.portion.unit==='g'?inspection.portion.promised:null;
    return {...row,grams,name:item.name,menu:item.photo,items:inspection?.items??JSON.parse(item.items??'[]')};
  }
  function finish(id,photo,reading,observed,expected=[]){
    const job=pending(id);
    requireOK(!job.grams||reading,'A photo of the serving and scale is required.');
    const promised=job.items.length?job.items.filter(i=>i.answer==='included'||i.boxes?.length):expected;
    const missing=promised.filter(i=>!observed.some(o=>o.label===i.label&&(!i.count||o.count>=i.count))).map(i=>i.label);
    const gap=job.grams?reading.grams-job.grams:null;
    const result={state:gap<0?'short':missing.length?'review':'recorded',missing,
      grams:reading?.grams??null,expected:job.grams,gap,box:reading?.box};
    db.prepare('UPDATE packing SET photo=?,result=? WHERE id=?').run(photo,JSON.stringify(result),id);
    return result;
  }
  return {summary,start,pending,finish};
}
