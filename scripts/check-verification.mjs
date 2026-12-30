// Local integration check. Throws away all records and keys on exit.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { generateKeyPairSync, randomBytes, createHash, sign } from 'node:crypto';
import { menuApi,menuStore } from '../menu-api.mjs';

const {publicKey,privateKey} = generateKeyPairSync('ed25519');
const store=menuStore(':memory:',{key:publicKey});
const hash = value => createHash('sha256').update(value).digest('hex');
let base;
const server = createServer(async (req,res) => {
  try { await menuApi(req,res,req.url,[base],store); }
  catch (error) { res.writeHead(error.status ?? 500); res.end(JSON.stringify({error:error.message})); }
});
try {
  await new Promise((resolve,reject) => server.once('error',reject).listen(0,'127.0.0.1',resolve));
  base = 'http://127.0.0.1:'+server.address().port;
  async function request(path='',body,expected=200,origin=true) {
    const response = await fetch(base+'/api/menu'+path,body ? {
      method:'POST', headers:{'content-type':'application/json',...(origin?{origin:base}:{})},body:JSON.stringify(body)
    } : {});
    const value = await response.json();
    assert.equal(response.status,expected,value.error);
    return value;
  }
  assert.deepEqual(await request(),[]);
  const photo = {data:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aZkAAAAASUVORK5CYII='};
  const testResult={version:'test',status:'quiet',alignment:{status:'quiet'},alerts:[]};
  const views=[1,2,3].map(n=>({result:testResult,photo:{data:'data:image/png;base64,'+Buffer.concat([
    Buffer.from(photo.data.split(',')[1],'base64'),Buffer.from([n])]).toString('base64')}}));
  await request('',{action:'dish',restaurant:'Test',name:'Test',photo},400);
  const {dish} = store.write({action:'publish',restaurant:'Test',name:'Test',photo,views,
    portion:{unit:'pieces',promised:1,menu:[[0.5,0.5]],top:[[0.5,0.5]]}});
  const [{current}] = await request('/diner');
  const packing={type:'as-advertised.packing.v1',dish,listing:current.id,photo:current.photo,ordered:Date.now(),code:'P-001'};
  const payload=JSON.stringify(packing);
  const signed={payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64url')};
  await request('',{action:'pack',...packing},403);
  await request('/packing',signed,403);
  const chosen=await request('/packing',signed,200,false);
  assert.equal(chosen.state,'pending');
  assert.equal((await request('/packing',signed,200,false)).id,chosen.id);
  assert.equal((await request())[0].packing.total,1);
  const score = async () => (await request('/diner'))[0].score;
  for (let i=0;i<10;i++) {
    const receipt = randomBytes(32).toString('base64url');
    const now = Date.now();
    const payload = JSON.stringify({type:'as-advertised.delivered.v1',dish,listing:current.id,photo:current.photo,
      buyer:hash('buyer'+i),purchase:hash('purchase'+i),item:hash('item'),receipt:hash(receipt),ordered:now,delivered:now});
    const event = {payload,signature:sign(null,Buffer.from(payload),privateKey).toString('base64url')};
    if (!i) {
      await request('/deliveries',event,403);
      await request('/deliveries',{...event,payload:payload+' '},403,false);
      console.log('PASS · Browser registrations and altered deliveries refused');
    }
    await request('/deliveries',event,200,false);
    assert.equal((await request('/deliveries',event,200,false)).duplicate,true);
    const lookup = await request('',{action:'receipt',receipt});
    assert.deepEqual(lookup,{dish,listing:current.id,photo:current.photo});
    const vote = {action:'feedback',dish,receipt,listing:current.id,answer:i<8?'match':'mismatch',small:i===0};
    await request('',vote);
    await request('',vote,403);
    if (i<9) assert.equal((await score()).percent,null);
  }
  assert.equal((await score()).percent,80);
  assert.equal((await request())[0].packing.policy.recheck,true);
  console.log('PASS · Signed packing requests and independent diner concerns drive sampling');
  assert.deepEqual((await request())[0].score,await score());
  console.log('PASS · Signed delivery through diner feedback, single-use receipts, score withheld until threshold');
  console.log('PASS · Merchant and diner views agree on 8 of 10 in isolated test memory');
} finally {
  server.close();
  store.close();
}
