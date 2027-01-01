import {test} from 'node:test';
import assert from 'node:assert/strict';
import {step,readout,compare} from '../public/pair-state.mjs';
function order(){
  const labels=list=>list.map(label=>({label}));
  return {ad:'ad',menu:labels(['Burger','Fries','Milkshake','Onion rings','Corn dog']),
    serving:'real',meal:labels(['Soft drink','Burger']),reviewed:[]};
}
test('reviewing an item does not change model evidence',()=>{
  const s=order(),after=step(s,'review','Corn dog');
  assert.deepEqual(readout(after).pending.map(x=>x.label),['Fries','Milkshake','Onion rings']);
  assert.equal(readout(after).gaps.length,4);
  assert.deepEqual(step(after,'review','Corn dog'),s);
  assert.throws(()=>step(s,'review','Burger'));
  assert.equal(compare([{label:'bowl',count:2}],[{label:'bowl',count:1}]).length,1);
});
test('checkout evidence survives a new menu, a report, a reply, resolution and undo',()=>{
  let s=step(order(),'replace','filtered');
  assert.equal(readout(s).current,'filtered');
  assert.equal(readout(s).ordered,'ad');
  assert.throws(()=>step(s,'report','  '));
  s=step(s,'report','No fries');
  assert.throws(()=>step(s,'report','Again'));
  assert.throws(()=>step(s,'resolve'));
  s=step(s,'reply','Fixed the menu');
  assert.equal(readout(s).status,'Merchant replied');
  s=step(s,'resolve');
  assert.equal(readout(s).status,'Resolved');
  assert.equal(s.report.note,'No fries');
  assert.equal(s.report.reply,'Fixed the menu');
  assert.equal(readout(step(s,'undo')).current,'ad');
});
test('a complaint can also arrive before correction',()=>{
  const s=step(step(order(),'report','No rings'),'replace','filtered');
  assert.equal(s.report.note,'No rings');
  assert.equal(s.serving,'real');
  assert.equal(readout(s).ordered,'ad');
  assert.equal(readout(s).current,'filtered');
});
