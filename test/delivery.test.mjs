import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { menuStore } from '../menu-api.mjs';

const hash = value => createHash('sha256').update(String(value)).digest('hex');
const day = 86400000;
const image = id => ({data: 'data:image/png;base64,' + Buffer.concat([
  Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(24,id)
]).toString('base64')});
const result = { version: 'test', status:'quiet', alignment:{status:'quiet'}, alerts:[] };

function setup(t) {
  let now = Date.now()-day;
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const db = menuStore(':memory:', { key: publicKey, clock: () => now });
  t.after(() => db.close());
  const {dish} = db.write({action:'dish',restaurant:'A',name:'B',photo:image(1)});
  const current = db.catalog(true)[0].current;
  const score = () => db.catalog(true).find(item => item.id === dish).score;
  function envelope(data) {
    const payload = JSON.stringify(data);
    return {payload, signature:sign(null,Buffer.from(payload),privateKey).toString('base64url')};
  }
  function event(i, patch = {}) {
    const receipt = randomBytes(32).toString('base64url');
    const data = {type:'as-advertised.delivered.v1',purchase:hash('purchase'+i), buyer:hash('buyer'+i),
      item:hash('item'),dish,listing:current.id,photo:current.photo,receipt:hash(receipt),ordered:now,delivered:now,...patch};
    return { data, send: () => db.register(envelope(data)),
      feedback: {action:'feedback',receipt,dish,listing:current.id,answer:'match'} };
  }
  function participate(i, answer, patch) {
    const entry = event(i,patch);
    entry.send();
    if (answer) db.write({...entry.feedback,answer});
    return entry;
  }
  function replace() {
    const {ticket} = db.write({action:'order',dish,listing:current.id,code:'x',photo:image(2),result});
    db.write({action:'replace',ticket,dish,listing:current.id,revision:1,photo:image(3)});
  }
  return {db,score,event,participate,envelope,replace,dish,current,tick:ms => { now += ms; }};
}

test('receipt-backed complaints lower the rate once per buyer and survive replacement',t=>{
  const {db,participate,event,score,dish,current}=setup(t);
  for(let i=0;i<10;i++)participate(i,'match');
  assert.equal(score().percent,100);
  const complain={action:'report',dish,listing:current.id,note:'Fries missing',category:'Missing item',result};
  for(let i=10;i<13;i++){
    const order=event(i);order.send();
    db.write({...complain,receipt:order.feedback.receipt,code:String(i),photo:image(i)});
    assert.throws(()=>db.write({...complain,receipt:order.feedback.receipt,code:'fake'+i,photo:image(i+40)}),/already used/);
  }
  assert.equal(score().percent,77);
  assert.equal(db.catalog(false)[0].recheck.verified,3);
  db.write({action:'correct',dish,listing:current.id,approve:true,method:'kitchen',photo:image(29)});
  assert.equal(score().percent,77);
  assert.equal(db.catalog(false)[0].recheck.due,false);
});
test('rejects missing provider, forged signature, substituted photo and browser bypass', t => {
  const offline = menuStore(':memory:');
  t.after(() => offline.close());
  assert.throws(() => offline.register({}), {status:503});
  assert.throws(() => offline.write({action:'feedback'}), {status:503});
  const {db,event,envelope,score,dish} = setup(t);
  const entry = event(1);
  const valid = envelope(entry.data);
  assert.throws(() => db.register({ ...valid, payload:valid.payload+' ' }),{status:403});
  assert.throws(() => db.register({...valid,signature:'x'.repeat(86)}),{status:403});
  assert.throws(() => db.write({action:'register',dish,...valid}),{status:400});
  assert.throws(() => event(2,{photo:hash(42)}).send(),{status:400});
  assert.throws(() => event(2,{delivered:entry.data.delivered+1}).send(),{status:400});
  assert.equal(score().eligible,0);
});

test('retries are idempotent, event and receipt reuse cannot add a vote, identifiers stay private', t => {
  const {db,event,score} = setup(t);
  const entry = event(1);
  assert.equal(entry.send().duplicate,false);
  assert.equal(entry.send().duplicate,true);
  assert.throws(() => event(1).send(),{status:409});
  assert.throws(() => event(2,{receipt:entry.data.receipt}).send(),{status:409});
  for (const bad of [{dish:'wrong'}, {listing:'wrong'}, {receipt:entry.data.receipt}, {answer:'fake'}]) {
    assert.throws(() => db.write({...entry.feedback,...bad}));
  }
  assert.equal(score().count,0);
  db.write(entry.feedback);
  assert.throws(() => db.write({...entry.feedback,answer:'mismatch'}),{status:403});
  entry.send();
  assert.equal(score().count,1);
  for (const view of [true,false]) {
    const serialized = JSON.stringify(db.catalog(view));
    for (const secret of [entry.feedback.receipt,entry.data.receipt,entry.data.buyer,entry.data.purchase]) {
      assert.equal(serialized.includes(secret),false);
    }
  }
});

test('minimum sample, distinct customers, response coverage, freshness and rolling expiry', t => {
  const {participate,score,tick} = setup(t);
  for (let i=0;i<9;i++) participate(i,'match');
  participate(9,'unsure');
  assert.equal(score().state,'collecting');
  assert.equal(score().matched,null);
  participate(10,'mismatch');
  assert.equal(score().percent,90);
  assert.deepEqual(score().interval,[59,99]);
  tick(1);
  participate(11,'mismatch',{buyer:hash('buyer0')});
  assert.equal(score().count,10);
  assert.equal(score().percent,80);
  for (let i=12;i<=50;i++) participate(i);
  assert.equal(score().coverage,20);
  assert.equal(score().percent,80);
  participate(51);
  assert.equal(score().state,'low-coverage');
  assert.equal(score().percent,null);
  tick(15*day);
  assert.equal(score().state,'stale');
  tick(76*day);
  assert.equal(score().eligible,0);
});

test('earlier receipts cannot overwrite more recent ratings and expired receipts fail', t => {
  const {participate,score,db,tick,event} = setup(t);
  const early = participate(0);
  const unused = participate(1);
  const delayed = event(15);
  tick(1000);
  participate(2,'mismatch',{buyer:early.data.buyer});
  for (let i=3;i<12;i++) participate(i,'match');
  db.write(early.feedback);
  assert.equal(score().percent,90);
  tick(7*day);
  assert.throws(() => db.write(unused.feedback),{status:403});
  assert.throws(() => delayed.send(),{status:400});
});

test('merchant cannot reset or steer a score, move a provider item or swap a receipt photo', t => {
  const {db,score,participate,replace,event,dish,current,tick} = setup(t);
  for (let i=0;i<10;i++) participate(i,'mismatch');
  const pending = participate(10);
  assert.equal(score().percent,0);
  tick(20);
  replace();
  const row = db.catalog(false)[0].orders[0];
  db.write({action:'review', dish, ticket:row.id,revision:1,verdict:'match',verified:true});
  assert.equal(score().percent,0);
  const target = db.write({action:'receipt',receipt:pending.feedback.receipt});
  assert.deepEqual(target,{dish,listing:current.id,photo:current.photo});
  db.write(pending.feedback);
  assert.equal(score().percent,9);
  const duplicate = db.write({action:'dish',restaurant:'A',name:'B2',photo:image(5)});
  const renamed = db.catalog(true)[0].current;
  assert.throws(() => event(11,{dish:duplicate.dish,listing:renamed.id,photo:renamed.photo}).send(),{status:409});
  assert.throws(() => event(12,{item:hash('different'),ordered:pending.data.ordered}).send(),{status:409});
  assert.throws(() => event(13).send(),{status:400});
  assert.equal(event(14,{ordered:pending.data.ordered}).send().registered,true);
  assert.equal(db.catalog(true)[0].score.percent,null);
});
