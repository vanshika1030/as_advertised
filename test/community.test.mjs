import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {community} from '../public/community.mjs';
import {examples} from '../public/feed-examples.mjs';

test('fictional reports load offline with credits, filters and no merchant actions',async t=>{
  const original=globalThis.fetch;
  t.after(()=>{globalThis.fetch=original});
  globalThis.fetch=async()=>({ok:true,json:async()=>[]});
  const nodes={};
  const root={querySelector:key=>nodes[key]??={value:''}};
  const render=merchant=>community(root,x=>x,merchant,[],()=>assert.fail('No demo replies'));
  await render(false);
  const grid=nodes['.community'];
  assert.equal((grid.innerHTML.match(/<article/g)||[]).length,4);
  assert.equal((grid.innerHTML.match(/Advertised · AI/g)||[]).length,4);
  assert.equal((grid.innerHTML.match(/>Received</g)||[]).length,4);
  grid.onclick({target:{dataset:{}}});
  for(const row of examples){
    assert(grid.innerHTML.includes(row.restaurant));
    assert.match(row.credits,/commons.wikimedia.org/);
    assert.match(row.credits,/AI-generated menu ad/);
    assert.match(row.credits,/creativecommons.org/);
    for(const path of [row.menu,row.photo]){
      const data=await readFile(new URL('../public'+path,import.meta.url));
      assert.equal(data.readUInt16BE(),0xffd8);
    }
  }
  nodes['#branch'].value=examples[0].restaurant;
  nodes['#branch'].onchange();
  assert.equal((grid.innerHTML.match(/<article/g)||[]).length,1);
  nodes['#source-filter'].value='local';
  nodes['#source-filter'].onchange();
  assert.doesNotMatch(grid.innerHTML,/<article/);
  await render(true);
  assert.doesNotMatch(grid.innerHTML,/<article/);
});
