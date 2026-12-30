import assert from 'node:assert/strict';
import { test } from 'node:test';
import { menuStore } from '../menu-api.mjs';
import { portion,retakes,signals,gramClaim,weightTarget,validateOffer,measuredPortion,status } from '../public/claims.mjs';
import { sampling } from '../packing.mjs';
import { resultPanel } from '../public/intake.mjs';
const photo=n=>({data:'data:image/png;base64,'+Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),Buffer.alloc(30,n)]).toString('base64')});
const result={version:'test',status:'quiet',alignment:{status:'quiet'},alerts:[],detectorAvailable:true};
const weight={unit:'g',promised:250,empty:42,full:292};
const body={action:'publish',restaurant:'Test',name:'Dish',photo:photo(1),
  portion:{unit:'pieces',promised:1,menu:[[.2,.3]],top:[[.5,.6]]},
  views:[2,3,4].map(i=>({photo:photo(i),result}))};
const setup=t=>{const db=menuStore(':memory:');t.after(()=>db.close());return db};
test('a missing serving signal survives every merchant answer',t=>{
  const db=setup(t);
  const inspection={...body,serverItems:[{label:'Rice',seen:[0,1]},{label:'Red sauce bowl',seen:[]}]};
  assert.throws(()=>db.write(inspection),/Review each/);
  const answers={Rice:'included','Red sauce bowl':'excluded'};
  assert.throws(()=>db.write({...inspection,answers}),/Change the listing/);
  assert.deepEqual(db.catalog(true),[]);
  db.write({...inspection,answers:{...answers,'Red sauce bowl':'included'}});
  const detail=db.catalog(false)[0].inspection;
  assert.equal(status(detail),'Review details');
  assert.match(resultPanel(detail,'photo'),/Not spotted in serving/);
  assert.deepEqual(db.catalog(true)[0].included,['Rice','Red sauce bowl']);
});
test('local pilot samples once per order, expires skipped checks and preserves a single photo',t=>{
  let now=Date.now(),roll=65;
  const db=menuStore(':memory:',{clock:()=>now,draw:()=>roll});t.after(()=>db.close());
  const ids=db.write({...body,serverItems:[{label:'Rice',seen:[0]}],answers:{Rice:'included'}});
  const pack=code=>db.write({action:'pack',code,...ids});
  const first=pack('abc');
  assert.equal(first.state,'pending');
  assert.equal(pack(' ABC ').id,first.id);
  assert.equal(pack('next').state,'skip');
  roll=1;
  assert.equal(pack('next').state,'skip');
  const second=pack('second');
  assert.equal(db.finishPacking(second.id,photo(6),[]).state,'review');
  assert.throws(()=>db.finishPacking(second.id,photo(7),[]),/closed/);
  const third=pack('third');
  assert.throws(()=>db.finishPacking(third.id,photo(6),[]),/fresh photo/);
  assert.equal(db.finishPacking(third.id,photo(8),[{label:'Rice'}]).state,'recorded');
  now+=16*60000;
  assert.equal(pack('abc').state,'missed');
  assert.throws(()=>db.finishPacking(first.id,photo(10),[]),/expired/);
  const result=db.catalog(false)[0].packing;
  assert.equal(result.total,4);
  assert.equal(result.sampled,3);
  assert.equal(result.policy.recheck,true);
  assert.equal(db.catalog(true)[0].score.percent,null);
  assert.equal(db.catalog(true)[0].packing,undefined);
  assert.equal(sampling(Array(5).fill({state:'recorded'}),0).percent,2);
  assert.equal(sampling([],1).percent,20);
});
test('new weight comes from photos and prior promises survive a recheck',()=>{
  const auto=measuredPortion(null,42,272);
  assert.equal(auto.promised,230);
  assert.equal(auto.fromScale,true);
  assert.equal(gramClaim('Tikka · ०.२५ kg','250 grams'),250);
  assert.equal(gramClaim('1,250g'),1250);
  assert.equal(gramClaim('२५० ग्राम'),250);
  assert.equal(gramClaim('250-gram serving'),250);
  assert.equal(gramClaim('₹250 / 2 portions'),null);
  assert.throws(()=>gramClaim('Rice 250g','300 g'));
  const fixed=weightTarget('Tikka','',null,weight);
  assert.equal(fixed,250);
  assert.equal(portion(measuredPortion(fixed,42,272)).gap,-20);
  assert.equal(validateOffer('Tikka','',{unit:'g'},250),250);
  assert.throws(()=>validateOffer('Tikka','',body.portion,250));
  assert.throws(()=>validateOffer('Tikka','',body.portion,null,weight));
  assert.throws(()=>validateOffer('Tikka','',{unit:'g',promised:230},null,weight));
  assert.throws(()=>validateOffer('Tikka','',{unit:'g',promised:230},250));
  assert.throws(()=>measuredPortion(null,300,250));
});
test('display-only images cannot corroborate one another or override a real food view',()=>{
  const screen={nameScore:.07,displayOnly:.10,topSimilarity:.99,similarity:.99};
  const food={nameScore:.26,displayOnly:-.05,topSimilarity:.76,similarity:.70};
  assert.deepEqual(retakes({views:[screen,screen,screen,screen]}),[0,1,2]);
  assert.deepEqual(retakes({views:[food,food,screen,food]}),[1]);
  assert.deepEqual(retakes({views:[food,food,food,food]}),[]);
});
test('portion calculator uses tare, requires a valid reading and compares against claim',()=>{
  assert.equal(portion(weight).actual,250);
  assert.equal(portion({...weight,full:272}).gap,-20);
  assert.equal(portion({...weight,full:250,empty:0}).ok,true);
  for(const empty of [null,'',-1,400])assert.throws(()=>portion({...weight,empty}));
  const count={unit:'pieces',promised:2,menu:[[.2,.5],[.9,.8]],top:[[.2,.3]]};
  assert.equal(portion(count).ok,false);
  assert.equal(portion({...count,top:count.menu}).ok,true);
  assert.throws(()=>portion({...count,top:[[2,0]]}));
});
test('three photos and measured portion gate creation, and private evidence stays off the diner menu',t=>{
  const db=setup(t);
  for(const patch of [{views:body.views.slice(0,2)},{views:Array(3).fill(body.views[0])},
     {portion:weight,tare:photo(9)},{portion:{unit:'g',promised:250},tare:photo(9)},
     {name:'250g pulao'},{portion:{...weight,full:272}},{portion:{unit:'pieces',promised:2,menu:[[0,0]],top:[[0,0]]}}]){
    assert.throws(()=>db.write({...body,...patch}),{status:400});
    assert.equal(db.catalog(false).length,0);
  }
  const {dish,listing}=db.write(body);
  assert.equal(db.catalog(true)[0].size,'1 piece');
  assert.equal(db.catalog(true)[0].inspection,undefined);
  const details=db.catalog(false)[0].inspection;
  assert.equal(details.views.length,3);
  assert.equal(details.scale,null);
  const next=db.write({...body,dish,listing,photo:photo(5)});
  assert.notEqual(next.listing,listing);
  assert.throws(()=>db.write({...body,dish,listing}),{status:409});
});
test('name checks reject unrelated angles and exclude their misleading flags', t=>{
  const db=setup(t);
  const menu={nameScore:.26,alternative:.21,similarity:1,topSimilarity:.73,sides:[],closest:'rice'};
  const pattern={...menu,nameScore:.01,similarity:.15,topSimilarity:.17};
  const model={views:[menu,menu,pattern,pattern]};
  assert.deepEqual(retakes(model),[1,2]);
  assert.throws(()=>db.write({...body,model}),{status:400});
  const flagged={...result,status:'review',alerts:[{label:'Green sauce bowl',kind:'bowl',boxes:[]}]};
  const check={...body,model,scale:null,sides:[],views:body.views.map(v=>({...v,result:flagged}))};
  assert.deepEqual(signals(check),[['Green sauce bowl',[0]]]);
  assert.match(resultPanel(check,'photo',1),/Excluded from comparison/);
  assert.equal(db.catalog(false).length,0);
  db.write({...body,model:{views:[menu,menu,menu,menu]}});
  assert.equal(db.catalog(false)[0].inspection.model.views.length,4);
});
test('local feed requires explicit opt-in, keeps original photo, hides codes and accepts replies',t=>{
  const db=setup(t);
  const {dish,listing}=db.write(body);
  const report={action:'report',dish,listing,code:'secretA',photo:photo(6),result,note:'private'};
  db.write(report);
  assert.deepEqual(db.feed(),[]);
  db.write({...report,category:'Missing item',photo:photo(7),share:true,code:'secretB',note:'side missing'});
  const before=db.feed();
  assert.equal(before.length,1);
  assert.doesNotMatch(JSON.stringify(before),/secret|private/);
  db.write({action:'respond',report:before[0].id,reply:'Checked',resolved:true});
  db.write({...body,dish,listing,photo:photo(8)});
  assert.equal(db.feed()[0].reply,'Checked');
  assert.equal(db.feed()[0].resolved,1);
  assert.notEqual(db.feed()[0].menu,db.catalog(true)[0].current.photo);
  assert.equal(db.catalog(true)[0].score.percent,null);
});
