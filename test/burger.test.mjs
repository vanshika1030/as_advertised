import {test} from 'node:test';
import assert from 'node:assert/strict';
import {advance,checklist,compareBurger,startOrder} from '../public/burger-state.mjs';

const image=(hash,labels,burger)=>({hash,items:labels.map(label=>({label})),burger});
const ad=image('ad',['Burger','Milkshake','Fries','Onion rings'],{Cheese:[.27]});
const meal=image('meal',['Burger','Soft drink'],{'Grilled patty':[.25],'Breaded patty':[.18]});
const second=image('second',['Burger'],{'Grilled patty':[.25],'Breaded patty':[.31],Fries:[.26]});
const draft=startOrder(ad,meal);
function report(permission){
  const sent=advance(advance(draft,'publish'),'report',{permission,note:'Missing fries'});
  return advance(sent,'open');
}
test('prechecked sides can be restored before publishing, without clearing photo evidence',()=>{
  assert.deepEqual(checklist(ad),['Burger','Fries','Onion rings','Milkshake','Cheese']);
  const missing=advance(draft,'toggle','Fries');
  assert.throws(()=>advance(missing,'publish'));
  assert.equal(advance(advance(missing,'toggle','Fries'),'publish').current,ad);
  assert.equal(report(false).report.flags.length,3);
});
test('new replacement is independently compared and the original stays on the complaint',()=>{
  const s=advance(report(true),'check',second);
  assert.deepEqual(s.attempts[0].flags.map(f=>f.label),['Fries','Patty looks different']);
  assert.throws(()=>advance(s,'approve','kitchen'));
  assert.throws(()=>advance(s,'check',ad));
  assert.equal(s.current,ad);
  const done=advance(s,'approve','diner');
  assert.equal(done.current,meal);
  assert.equal(done.ad,ad);
  assert.equal(done.report.note,'Missing fries');
  assert.throws(()=>advance(done,'report',{note:'retry'}));
});
test('diner can decline and merchant can supply a fresh kitchen photo',()=>{
  const s=advance(advance(report(false),'request'),'respond',false);
  assert.throws(()=>advance(s,'check',meal));
  assert.throws(()=>advance(s,'approve','diner'));
  const kitchen={...meal,hash:'kitchen'};
  assert.equal(advance(advance(s,'check',kitchen),'approve','kitchen').current,kitchen);
  const consent=advance(advance(s,'request'),'respond',true);
  assert.equal(advance(consent,'approve','diner').current,meal);
  assert.deepEqual(compareBurger(kitchen,meal),[]);
});
