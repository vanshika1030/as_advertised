// Exercise the real offline reader and menu transaction using temporary JPEGs in memory.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { menuApi,menuStore } from '../menu-api.mjs';
import { resultPanel } from '../public/intake.mjs';

const images=JSON.parse(execFileSync(process.env.AS_ADVERTISED_PYTHON || 'python',['-B','-c',`
import sys,base64,json
sys.path.insert(0,'scripts')
from test_scale import display
print(json.dumps([base64.b64encode(x).decode() for x in [
    display('42 g'),display('292 g',filled=True),display('272 g',filled=True),
    display('100'),display('20'),display('30'),display('20 kg'),
    display('292 g'),display('250 g',border=False),display('42 g')+b'tag',display('150 g',filled=True)
]]))
`],{encoding:'utf8'})).map(data=>({data:'data:image/jpeg;base64,'+data}));
const [tare,full,short,menu,top,close,wrong,edited,label,reused,underfilled]=images;
const db=menuStore(':memory:');
let base;
const server=createServer(async(req,res)=>{
  try{await menuApi(req,res,req.url,[base],db)}
  catch(e){res.writeHead(e.status??500);res.end(JSON.stringify({error:e.message}))}
});
const result={version:'test',status:'quiet',alignment:{status:'quiet'},alerts:[],detectorAvailable:true};
const views=[top,full,close].map(photo=>({photo,result}));
const item={action:'publish',name:'Tikka',restaurant:'Test',photo:menu,
  views,tare,portion:{unit:'g',promised:250}};
async function post(body,expected=200){
  const r=await fetch(base+'/api/menu',{method:'POST',headers:{'content-type':'application/json',origin:base},body:JSON.stringify(body)});
  const data=await r.json();
  assert.equal(r.status,expected,data.error);
  return data;
}
try{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port;
  await post({...item,portion:{...item.portion,full:990,empty:0}},400);
  assert.deepEqual(await post({action:'read-menu',photo:label}),{grams:250});
  await post({...item,photo:label,portion:{unit:'pieces',promised:1}},400);
  await post({action:'read-scale',photo:label},422);
  await post({action:'read-scale',photo:wrong},422);
  const reads=await Promise.all([tare,full].map(async photo=>post({action:'read-scale',photo})));
  reads.push(await post({action:'read-scale',photo:short}));
  assert.deepEqual(reads.map(r=>r.grams),[42,292,272]);
  assert.equal(reads[0].scene,undefined);
  assert.match((await post({action:'weigh-pair',tare,full:edited},422)).error,/Only the display/);
  assert.deepEqual(await post({action:'weigh-pair',tare,full}),{net:250});
  assert.deepEqual(await post({action:'weigh-pair',tare,full:short}),{net:230});
  assert.throws(()=>db.write({...item,views:[views[0],{result,photo:short},views[2]]}),/portion difference/);
  assert.throws(()=>db.write({...item,portion:{unit:'g'},photo:label,views:[views[0],{result,photo:short},views[2]]}),/portion difference/);
  assert.throws(()=>db.write({...item,tare:full}),/separate empty/);
  assert.throws(()=>db.write({...item,tare:short,views:[views[0],{result,photo:tare},views[2]]}),/exceed/);
  assert.deepEqual(db.catalog(false),[]);
  db.write({...item,portion:{unit:'g'}});
  const details=db.catalog(false)[0].inspection;
  assert.equal(details.weightEvidence.full.grams,292);
  assert.equal(details.weightEvidence.empty.grams,42);
  assert.equal(details.portion.promised,250);
  assert.equal(details.portion.fromScale,true);
  assert.equal(details.weightEvidence.empty.scene,undefined);
  assert.match(resultPanel(details,'menu'),/250 g net/);
  assert.match(resultPanel(details,'menu'),/New listing weight/);
  assert.match(resultPanel(details,'menu'),/reads agree/);
  assert.throws(()=>db.write({...item,name:'Other dish'}),/already used/);
  assert.match((await post({action:'weigh-pair',tare:reused,full:short},409)).error,/used before/);
  assert.equal(db.catalog(true)[0].inspection,undefined);
  assert.equal(db.catalog(true)[0].weightSource,'photos');
  const current=db.catalog(false)[0];
  const job=db.write({action:'pack',dish:current.id,listing:current.current.id,code:'A1'});
  assert.equal(job.grams,250);
  assert.throws(()=>db.finishPacking(job.id,full,[]),/fresh photo/);
  await post({action:'read-scale',photo:underfilled});
  const packed=db.finishPacking(job.id,underfilled,[]);
  assert.equal(packed.state,'short');
  assert.equal(packed.gap,-100);
  assert.equal(db.catalog(false)[0].packing.policy.percent,20);
  assert.equal(db.catalog(true)[0].packing,undefined);
  console.log('PASS · Packing audit on 250 g listing detected 150 g, escalated sampling, no public score change');
  assert.throws(()=>db.write({...item,dish:db.catalog(true)[0].id,listing:db.catalog(true)[0].current.id,
    portion:{unit:'pieces',promised:1,menu:[[.1,.3]],top:[[.4,.6]]}}),/promises 250 g/);
  console.log('PASS · Local OCR, printed claims, swapped weights, changed digits, short serving, automatic listing, reuse and diner privacy');
}finally{server.close();db.close()}

