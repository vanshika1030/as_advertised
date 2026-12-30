import { test } from 'node:test';
import assert from 'node:assert/strict';
import { menuStore } from '../menu-api.mjs';

const image = (id) => ({
  data: 'data:image/png;base64,' + Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), Buffer.alloc(32,id)]).toString('base64')
});
const result = { version: 'test', status: 'quiet', alignment: { status: 'quiet' }, alerts: [] };

function fixture(t, options) {
  const store = menuStore(':memory:', options);
  t.after(() => store.close());
  assert.deepEqual(store.catalog(false), []);
  const {dish} = store.write({action: 'dish', restaurant: 'test', name: 'dish', photo: image(1)});
  const listing = store.catalog(false)[0].current.id;
  const record = (action, code, id) => store.write({action, dish, listing, code, note: 'Review', result, photo: image(id)});
  const review = (ticket, code, verdict, revision = 1) => store.write({action:'review', dish, ticket, code, verdict, revision, verified:true});
  return {store, dish, listing, record, review, score: () => store.catalog(true)[0].score};
}

test('merchant reviews, legacy verified flags and browser results cannot contribute to the public score', t => {
  const {store, dish, record, review, score} = fixture(t);
  const {ticket} = record('order','abc',2);
  assert.throws(() => record('order',' A B C ',3), {status:409});
  assert.throws(() => record('order','def',2), {status:409});
  assert.throws(() => record('order','def',1), {status:409});
  assert.equal(score().percent, null);
  review(ticket,'ABC','match');
  assert.equal(score().state,'offline');
  assert.equal(score().percent,null);
  const other = record('order','def',3);
  review(other.ticket,'def','mismatch');
  assert.equal(score().count,0);
  assert.throws(() => review(ticket,'abc','mismatch'), {status:409});
  review(ticket,'abc','unclear',2);
  assert.equal(score().percent,null);
});

test('diner reports link to a single ticket, remain unscored, and cannot become listing photos', t => {
  const {store, dish, listing, record, review, score} = fixture(t);
  const {ticket} = record('report','B7',2);
  assert.throws(() => review(ticket,'B7','mismatch'), {status:400});
  assert.equal(score().percent,null);
  assert.equal(record('order','B7',3).ticket,ticket);
  assert.throws(() => record('report','B7',4), {status:409});
  review(ticket,'B7','match',2);
  assert.throws(() => store.write({action:'replace',ticket,dish,listing,revision:3,photo:image(2)}), {status:400});
  const second = record('order','B8',4);
  review(second.ticket,'B8','match');
  record('report','B8',5);
  assert.equal(score().count,0);
  assert.equal(store.catalog(true)[0].orders,undefined);
  assert.equal(store.catalog(false)[0].orders[0].evidence.length,2);
});

test('a replacement starts a new version and late evidence stays with its original listing', t => {
  const {store,dish,listing,record,review,score} = fixture(t);
  const {ticket} = record('order','x',2);
  const update = {action:'replace',ticket,dish,listing,revision:1,photo:image(3)};
  review(ticket,'x','mismatch');
  store.write({...update,revision:2});
  assert.equal(score().percent,null);
  assert.equal(store.catalog(false)[0].versions[1].id,listing);
  assert.equal(store.catalog(false)[0].orders[0].verdict,'mismatch');
  assert.equal(store.listingFor(dish,'x').id,listing);
  assert.throws(() => record('order','z',4),{status:409});
  assert.equal(record('report','x',4).ticket,ticket);
  assert.equal(store.catalog(false)[0].orders.length,1);
});
