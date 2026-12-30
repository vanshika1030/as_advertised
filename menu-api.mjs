import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { cleanCheck, photo, readJson } from './review-api.mjs';
import { ReviewError } from './review-state.mjs';
import { deliveryLedger, providerKey } from './delivery.mjs';
import { packingLedger } from './packing.mjs';
import { portion, categories, retakes, validateOffer, gramClaim, measuredPortion, reviewItems } from './public/claims.mjs';
import { inspectPhotos, inventory, compareInventory,comparePacking } from './dish-model.mjs';
import { scanScale,scanFor,readingForDisplay,checkPair,sameScene } from './scale.mjs';

function printedWeight(scan){
  try{return gramClaim(...(scan?.texts??[]))}
  catch(error){throw new ReviewError(422,error.message)}
}

function requireValue(condition, message, status = 400) {
  if (!condition) throw new ReviewError(status, message);
}

function text(value, max, required = true) {
  const result = typeof value === 'string' ? value.trim() : '';
  requireValue((!required || result.length) && result.length <= max, 'Check the required fields and their lengths.');
  return result;
}

export function menuStore(filename, { key = null, clock = Date.now, draw } = {}) {
  const db = new DatabaseSync(filename);
  db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;');
  db.exec('CREATE TABLE IF NOT EXISTS photos(id TEXT PRIMARY KEY, mime TEXT, data BLOB);' +
    'CREATE TABLE IF NOT EXISTS dishes(id TEXT PRIMARY KEY, restaurant TEXT, name TEXT, description TEXT, identity TEXT UNIQUE);' +
    'CREATE TABLE IF NOT EXISTS listings(id TEXT PRIMARY KEY, dish TEXT REFERENCES dishes, version INTEGER, photo TEXT REFERENCES photos, created TEXT, source TEXT, UNIQUE(dish,version));' +
    'CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, dish TEXT REFERENCES dishes, listing TEXT REFERENCES listings, code TEXT, verdict TEXT, reviewed TEXT, revision INTEGER, UNIQUE(dish,code));' +
    'CREATE TABLE IF NOT EXISTS evidence(id TEXT PRIMARY KEY, ticket TEXT REFERENCES orders, kind TEXT, photo TEXT REFERENCES photos, note TEXT, result TEXT, created TEXT, UNIQUE(ticket,kind), UNIQUE(photo));');
  db.exec(`CREATE TABLE IF NOT EXISTS inspections(listing TEXT PRIMARY KEY REFERENCES listings, details TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS weighed_photos(photo TEXT PRIMARY KEY REFERENCES photos, listing TEXT REFERENCES listings);
    CREATE TABLE IF NOT EXISTS scale_scenes(photo TEXT PRIMARY KEY REFERENCES weighed_photos, grams INTEGER, scene TEXT);
    CREATE INDEX IF NOT EXISTS by_weight ON scale_scenes(grams);
    CREATE TABLE IF NOT EXISTS reports(evidence TEXT PRIMARY KEY REFERENCES evidence, category TEXT NOT NULL,
      shared INTEGER NOT NULL, reply TEXT, resolved INTEGER NOT NULL DEFAULT 0);`);
  const deliveries = deliveryLedger(db, key, clock);
  const packing=packingLedger(db,{deliveries,connected:Boolean(key),clock,draw,orderCode});
  const all = (sql, ...args) => db.prepare(sql).all(...args);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const run = (sql, ...args) => db.prepare(sql).run(...args);
  const active = dish => get('SELECT * FROM listings WHERE dish=? ORDER BY version DESC LIMIT 1', dish);
  const findOrder = (dish, code) => get('SELECT * FROM orders WHERE dish=? AND code=?', dish, code);
  function orderCode(input) {
    const code = text(input, 70);
    requireValue(!/^[A-Za-z0-9_-]{43}$/.test(code) && !code.includes('#receipt='),
      'Keep your private receipt code separate. Use the order ID here.');
    return code.toUpperCase().replace(/\s+/g, '');
  }
  function insertPhoto(input, evidence = false) {
    const { bytes, meta } = photo(input);
    const id = createHash('sha256').update(bytes).digest('hex');
    if (evidence) {
      requireValue(!get('SELECT 1 FROM packing WHERE photo=?',id)&&!get('SELECT 1 FROM weighed_photos WHERE photo=?',id),
        'Choose a fresh order photo.',409);
      requireValue(!get('SELECT id FROM evidence WHERE photo=?', id) && !get('SELECT id FROM listings WHERE photo=?', id),
        'This photo was already used. Add a fresh picture of the order.', 409);
    }
    run('INSERT OR IGNORE INTO photos VALUES(?,?,?)', id, meta.type, bytes);
    return id;
  }
  function catalog(diner) {
    const orders = diner ? [] : all('SELECT * FROM orders ORDER BY rowid DESC');
    const listings = all('SELECT * FROM listings ORDER BY version DESC');
    const evidence = diner ? [] : all('SELECT e.*,r.category,r.shared,r.reply,r.resolved FROM evidence e LEFT JOIN reports r ON r.evidence=e.id ORDER BY e.rowid DESC').map(row => ({...row, result: JSON.parse(row.result)}));
    return all('SELECT id,restaurant,name,description FROM dishes ORDER BY rowid DESC').map(dish => {
      const versions = listings.filter(item => item.dish === dish.id);
      const score = deliveries.score(dish.id);
      const current = versions[0];
      const inspection = JSON.parse(get('SELECT details FROM inspections WHERE listing=?',current.id)?.details ?? 'null');
      const size = inspection ? inspection.portion.promised+' '+(inspection.portion.promised===1&&inspection.portion.unit==='pieces'?'piece':inspection.portion.unit) : '';
      if (diner) return {...dish, size, score,
        included:inspection?.items?.filter(i=>i.answer==='included').map(i=>i.label)??[],
        unseen:inspection?.items?.filter(i=>i.answer==='included'&&!i.seen.length).map(i=>i.label)??[],
        weightSource:inspection?.portion.unit==='g'?(inspection.weightEvidence?'photos':'legacy'):null,
        current: { id: current.id, photo: current.photo }};
      const history = orders.filter(row => row.dish === dish.id).map(row => ({
        ...row, evidence: evidence.filter(item => item.ticket === row.id)
      }));
      return {...dish, size, inspection, score, current, versions, orders: history,packing:packing.summary(dish.id,current.id)};
    });
  }
  function feed() {
    return all(`SELECT e.id,e.created,e.note,e.photo,e.result,r.category,r.reply,r.resolved,
      l.photo AS menu,d.restaurant,d.name,d.id AS dish FROM reports r JOIN evidence e ON e.id=r.evidence
      JOIN orders o ON o.id=e.ticket JOIN listings l ON l.id=o.listing JOIN dishes d ON d.id=o.dish
      WHERE r.shared=1 AND e.kind='report' ORDER BY e.rowid DESC`).map(({result,...row})=>({
        ...row, findings:JSON.parse(result).alerts.filter(a=>['bowl','ingredient','count'].includes(a.kind)).map(a=>a.label)
      }));
  }
  function checkScalePair(empty,full){
    checkPair(empty,full);
    for(const reading of [empty,full]){
      const candidates=all('SELECT scene FROM scale_scenes WHERE grams=?',reading.grams);
      requireValue(!candidates.some(other=>sameScene(other,reading)),
        'A scale photo appears to have been used before. Weigh a fresh serving.',409);
    }
  }
  function publish(input,now) {
    const name=text(input.name,90), restaurant=text(input.restaurant,100);
    const description=text(input.description,300,false);
    const previous=input.dish && active(text(input.dish,40));
    if(input.dish) {
      const existing=get('SELECT * FROM dishes WHERE id=?',input.dish);
      requireValue(previous && previous.id===input.listing && existing.name===name && existing.restaurant===restaurant,
        'This menu changed. Reopen the dish and run the check again.',409);
    }
    const p=input.portion;
    requireValue(p && typeof p==='object','Declare the serving size.');
    requireValue(Array.isArray(input.views)&&input.views.length===3,'Add top, side and close-up photos.');
    const photoId=insertPhoto(input.photo);
    const prior=previous?JSON.parse(get('SELECT details FROM inspections WHERE listing=?',previous.id)?.details??'null')?.portion:null;
    const printed=input.serverPrinted??printedWeight(scanFor('menu:'+photoId));
    let target;
    try{target=validateOffer(name,description,p,printed,prior)}catch(e){throw new ReviewError(400,e.message)}
    const views=input.views.map(view=>({
      photo:insertPhoto(view?.photo),result:cleanCheck(view?.result),camera:view.camera===true
    }));
    requireValue(new Set(views.map(v=>v.photo)).size===3,'Use a different photo for each view.');
    let measurement,scale=null,weightEvidence=null;
    if(p.unit==='g'){
      requireValue(!('empty' in p || 'full' in p || 'scale' in input || 'sideScale' in input),
        'Manual weight entries are disabled. Photograph the empty and filled container.');
      const tare=insertPhoto(input.tare);
      scale=views[1].photo;
      requireValue(!views.some(v=>v.photo===tare) && tare!==photoId,'Use a separate empty-container photo.');
      for(const hash of [tare,scale]){
        requireValue(!get('SELECT 1 FROM weighed_photos WHERE photo=?',hash),'A scale photo was already used. Weigh a fresh serving.',409);
      }
      const empty=scanFor(tare),full=scanFor(scale);
      requireValue(empty&&full,'Read both scale displays again before saving.');
      checkScalePair(empty,full);
      try{measurement=measuredPortion(target,empty.grams,full.grams)}catch(e){throw new ReviewError(400,e.message)}
      weightEvidence={empty:{...readingForDisplay(empty),photo:tare},full:{...readingForDisplay(full),photo:scale}};
    }else measurement={unit:p.unit,promised:p.promised,menu:p.menu,top:p.top};
    let measured;
    try { measured=portion(measurement); } catch(e) { throw new ReviewError(400,e.message); }
    requireValue(measured.ok,'Resolve the portion difference before saving.');
    const sides=description.split(',').map(x=>x.trim().slice(0,60)).filter(Boolean).slice(0,5);
    const numeric=x=>{requireValue(Number.isFinite(x)&&Math.abs(x)<=1.01,'Invalid model result.');return x;};
    let model=null;
    if(input.model){
      requireValue(Array.isArray(input.model.views)&&input.model.views.length===4,'Expected four dish comparisons.');
      model={model:'OpenCLIP ViT-B/32',views:input.model.views.map(v=>{
        requireValue(Array.isArray(v?.sides)&&v.sides.length===sides.length,'Check ingredient fields.');
        return {closest:text(v.closest,80),alternative:numeric(v.alternative),nameScore:numeric(v.nameScore),
          similarity:numeric(v.similarity),topSimilarity:numeric(v.topSimilarity),displayOnly:numeric(v.displayOnly??0),sides:v.sides.map(numeric)};
      })};
      requireValue(!retakes(model).length,'Replace unrelated reference photos and run the checks again.');
    }
    let dish=input.dish,listing=randomUUID();
    if(!dish){
      dish=mutate({action:'dish',photo:input.photo,name,restaurant,description}).dish;
      listing=active(dish).id;
    } else {
      run('UPDATE dishes SET description=? WHERE id=?',description,dish);
      run('INSERT INTO listings VALUES(?,?,?,?,?,?)',listing,dish,previous.version+1,photoId,now,null);
    }
    if(weightEvidence){
      for(const reading of Object.values(weightEvidence)){
        run('INSERT INTO weighed_photos VALUES(?,?)',reading.photo,listing);
        run('INSERT INTO scale_scenes VALUES(?,?,?)',reading.photo,reading.grams,scanFor(reading.photo).scene);
      }
    }
    let items;
    try{items=reviewItems(input.serverItems??[],input.answers)}catch(e){throw new ReviewError(400,e.message)}
    requireValue(!items.some(i=>i.answer==='excluded'),'Change the listing photo to remove items you do not serve.');
    run('INSERT INTO inspections VALUES(?,?)',listing,JSON.stringify({views,portion:measurement,model,scale,weightEvidence,sides,items}));
    return {dish,listing};
  }
  function mutate(input) {
    if(input.action==='pack')return packing.start(input);
    if (input.action === 'receipt' || input.action === 'feedback') return deliveries.receipt(input);
    const id = randomUUID(), now = new Date(clock()).toISOString();
    if(input.action==='publish') return publish(input,now);
    if(input.action==='respond'){
      const report=text(input.report,40);
      requireValue(get('SELECT 1 FROM reports WHERE evidence=?',report),'Report unavailable.',404);
      run('UPDATE reports SET reply=?,resolved=? WHERE evidence=?',text(input.reply,400),Number(input.resolved===true),report);
      return {saved:true};
    }
    if (input.action === 'dish') {
      const name = text(input.name, 90), restaurant = text(input.restaurant, 100);
      const identity = JSON.stringify([restaurant, name].map(part => part.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ')));
      requireValue(!get('SELECT id FROM dishes WHERE identity=?', identity), 'This dish already exists here. Choose it from the menu.', 409);
      run('INSERT INTO dishes VALUES(?,?,?,?,?)', id, restaurant, name, text(input.description, 300, false), identity);
      run('INSERT INTO listings VALUES(?,?,?,?,?,?)', randomUUID(), id, 1, insertPhoto(input.photo), now, null);
      return { dish: id };
    }
    const dish = text(input.dish, 40);
    const current = active(dish);
    requireValue(current, 'Choose a saved dish.', 404);
    if (['order', 'report'].includes(input.action)) {
      const code = orderCode(input.code);
      const existing = findOrder(dish, code);
      const listing = existing?.listing ?? current.id;
      requireValue(listing === input.listing, 'The listing changed. Refresh and compare the photos again.', 409);
      const ticket = existing?.id ?? id;
      requireValue(!get('SELECT id FROM evidence WHERE ticket=? AND kind=?', ticket, input.action),
        'There is already a photo of this type for this order ID.', 409);
      const note = text(input.note, 500, input.action === 'report');
      const result = cleanCheck(input.result);
      const picture = insertPhoto(input.photo, true);
      if (!existing) run('INSERT INTO orders VALUES(?,?,?,?,?,?,?)', ticket, dish, listing, code, 'pending', null, 1);
      else run('UPDATE orders SET revision=revision+1 WHERE id=?', ticket);
      const evidence=randomUUID();
      run('INSERT INTO evidence VALUES(?,?,?,?,?,?,?)', evidence, ticket, input.action, picture, note, JSON.stringify(result), now);
      if(input.action==='report'){
        const category=input.category??'Other';
        requireValue(categories.includes(category),'Choose a complaint type.');
        run('INSERT INTO reports(evidence,category,shared) VALUES(?,?,?)',evidence,category,Number(input.share===true));
      }
      return { dish, ticket };
    }
    const ticket = get('SELECT * FROM orders WHERE dish=? AND id=?', dish, text(input.ticket, 40));
    requireValue(ticket, 'Order unavailable.', 404);
    requireValue(ticket.revision === input.revision, 'Order updated. Refresh before saving your decision.', 409);
    const merchant = get("SELECT * FROM evidence WHERE ticket=? AND kind='order'", ticket.id);
    if (input.action === 'review') {
      const verdict = input.verdict;
      requireValue(['match', 'mismatch', 'unclear'].includes(verdict), 'Choose a review outcome.');
      requireValue(merchant || verdict === 'unclear', 'Add an order photo before recording a kitchen decision.');
      run('UPDATE orders SET verdict=?, reviewed=?, revision=revision+1 WHERE id=?', verdict, now, ticket.id);
      return { dish, ticket: ticket.id };
    }
    requireValue(input.action === 'replace', 'Unknown menu action.');
    requireValue(merchant, 'Choose a merchant order photo.');
    requireValue(input.listing === current.id && ticket.listing === current.id, 'This listing was already replaced.', 409);
    const image = insertPhoto(input.photo);
    requireValue(image !== current.photo, 'The listing already uses this image.');
    requireValue(!get("SELECT id FROM evidence WHERE kind='report' AND photo=?", image), 'Use a merchant photo for the listing.');
    run('INSERT INTO listings VALUES(?,?,?,?,?,?)', id, dish, current.version + 1, image, now, ticket.id);
    return { dish, listing: id };
  }
  function transaction(operation) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = operation();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
  return { catalog, feed, checkScalePair, write: input => transaction(() => mutate(input)),
    registerPacking: envelope=>transaction(()=>packing.start(deliveries.signedEvent(envelope),true)),
    pending:packing.pending,
    finishPacking:(id,picture,observed,expected=[])=>transaction(()=>{
      const job=packing.pending(id);
      const hash=createHash('sha256').update(photo(picture).bytes).digest('hex');
      requireValue(!get('SELECT 1 FROM photos WHERE id=?',hash),'Use a fresh photo for this order.',409);
      const proof=insertPhoto(picture,true);
      const reading=job.grams?scanFor(proof):null;
      if(reading){
        const matches=all('SELECT scene FROM scale_scenes WHERE grams=?',reading.grams);
        requireValue(!matches.some(r=>sameScene(r,reading)),'This scale photo looks reused. Take a fresh photo.',409);
        run('INSERT INTO weighed_photos VALUES(?,?)',proof,job.listing);
        run('INSERT INTO scale_scenes VALUES(?,?,?)',proof,reading.grams,reading.scene);
      }
      return packing.finish(id,proof,reading,observed,expected);
    }),
    register: envelope => transaction(() => deliveries.register(envelope)),
    close: () => db.close(),
    image: id => get('SELECT * FROM photos WHERE id=?', id),
    listingFor(dish, code) {
      const existing = findOrder(dish, orderCode(code));
      const listing = existing ? get('SELECT * FROM listings WHERE id=?', existing.listing) : active(dish);
      requireValue(listing, 'Choose a saved dish.', 404);
      return { id: listing.id, photo: listing.photo };
    }
  };
}

let store;
function localStore() {
  if (!store) {
    const dir = resolve(process.env.AS_ADVERTISED_MENU_DIR || resolve(process.env.LOCALAPPDATA || homedir(), 'AsAdvertised', 'menu'));
    const key = providerKey();
    if (process.env.AS_ADVERTISED_MENU_DIR === ':memory:') store = menuStore(':memory:', { key });
    else {
      mkdirSync(dir, {recursive: true, mode: 0o700});
      store = menuStore(resolve(dir, 'catalog.sqlite'), { key });
    }
  }
  return store;
}
export async function menuApi(req,res,pathname,origins,store=localStore()) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  const json = data => {
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify(data));
  };
  if (req.method === 'GET') {
    if(pathname==='/api/menu/feed') return json(store.feed());
    if (pathname === '/api/menu' || pathname === '/api/menu/diner') return json(store.catalog(pathname.endsWith('/diner')));
    const imageId = /^\/api\/menu\/image\/([a-f0-9]{64})$/.exec(pathname);
    const image = imageId && store.image(imageId[1]);
    requireValue(image, 'Photo unavailable.', 404);
    res.setHeader('Content-Type', image.mime);
    return res.end(image.data);
  }
  if (req.method === 'POST' && ['/api/menu/deliveries','/api/menu/packing'].includes(pathname)) {
    requireValue(!req.headers.origin && req.headers['content-type'] === 'application/json',
      'Server delivery events only.', 403);
    const event=await readJson(req,8192);
    return json(pathname.endsWith('/packing')?store.registerPacking(event):store.register(event));
  }
  requireValue(req.method === 'POST' && pathname === '/api/menu', 'Unknown action.', 405);
  requireValue(origins.includes(req.headers.origin) && req.headers['content-type'] === 'application/json',
    'Open the local menu workspace to save a change.', 403);
  const input = await readJson(req);
  if(input.action==='packing-photo'){
    const id=text(input.id,40);
    const job=store.pending(id);
    if(job.grams)await scanScale(input.photo);
    const saved=store.image(job.menu);
    const menu={data:'data:'+saved.mime+';base64,'+Buffer.from(saved.data).toString('base64')};
    const {expected,observed}=await comparePacking(menu,input.photo,job.name);
    return json(store.finishPacking(id,input.photo,observed,expected));
  }
  if(input.action==='read-menu')return json({grams:printedWeight(await scanScale(input.photo,true))});
  if(input.action==='ingredients')return json({items:await inventory(input.photo)});
  if(input.action==='read-scale')return json(readingForDisplay(await scanScale(input.photo)));
  if(input.action==='weigh-pair'){
    const [empty,full]=await Promise.all([scanScale(input.tare),scanScale(input.full)]);
    store.checkScalePair(empty,full);
    return json({net:full.grams-empty.grams});
  }
  if(input.action==='publish'&&input.portion?.unit==='g'){
    requireValue(!('empty' in input.portion || 'full' in input.portion || 'scale' in input || 'sideScale' in input),'Manual weight entries are disabled.');
    await Promise.all([scanScale(input.tare),scanScale(input.views?.[1]?.photo)]);
  }
  if(input.action==='recognize'){
    const result=await inspectPhotos(input);
    if(input.warmup===true||!input.withItems)return json(result);
    return json({...result,items:await compareInventory(input)});
  }
  if(input.action==='publish'){
    const printed=input.serverPrinted=printedWeight(await scanScale(input.photo,true));
    try{validateOffer(input.name,input.description,input.portion??{},printed)}catch(error){throw new ReviewError(400,error.message)}
    input.serverItems=await compareInventory(input);
    // Never trust a name/retake decision supplied by the browser.
    input.model=null;
    try{input.model=await inspectPhotos(input)}
    catch(error){
      if(input.portion?.unit==='g'||error.status!==503)throw error;
    }
  }
  requireValue(!['dish','replace'].includes(input.action),'Run the three-view check before saving this listing.');
  if (input.action === 'lookup') return json(store.listingFor(text(input.dish,40),input.code));
  return json(store.write(input));
}
