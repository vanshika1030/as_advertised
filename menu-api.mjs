import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { cleanCheck, photo, readJson } from './review-api.mjs';
import { ReviewError } from './review-state.mjs';
import { deliveryLedger, providerKey } from './delivery.mjs';
import { packingLedger } from './packing.mjs';
import { portion, categories, retakes, validateOffer, gramClaim, measuredPortion, reviewItems } from './public/claims.mjs';
import { inspectPhotos, inventory, compareInventory,comparePacking,thumbOf,hasFoodScene,checkReplacement,burgerHints } from './dish-model.mjs';
import { scanScale,scanFor,readingForDisplay,checkPair,sameScene } from './scale.mjs';
import { checklist,compareBurger } from './public/burger-state.mjs';

const observation=items=>({items,burger:burgerHints(items)});
function suggestions(items){
  if(!burgerHints(items))return items;
  const existing=new Set(items.map(item=>item.label));
  return [...items,...checklist(observation(items)).filter(label=>!existing.has(label)).map(label=>({label,boxes:[]}))];
}
function burgerDifferences(menu,meal){
  if(!burgerHints(menu)||!burgerHints(meal))return null;
  return compareBurger(observation(menu),observation(meal));
}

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
    CREATE TABLE IF NOT EXISTS declarations(listing TEXT PRIMARY KEY REFERENCES listings, items TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS rejected_images(photo TEXT PRIMARY KEY, thumb TEXT);
    -- Old versions also wrote tentative checkbox selections to rejected_images.
    -- Only actual reports can place a lasting hold on a listing photo.
    CREATE VIEW IF NOT EXISTS reported_photos AS
      SELECT DISTINCT l.photo AS photo, r.thumb AS thumb FROM listings l
      JOIN orders o ON o.listing=l.id JOIN evidence e ON e.ticket=o.id
      LEFT JOIN rejected_images r ON r.photo=l.photo WHERE e.kind='report';
    CREATE TABLE IF NOT EXISTS report_checks(evidence TEXT PRIMARY KEY REFERENCES reports,
      reuse INTEGER NOT NULL, verified INTEGER NOT NULL, missing TEXT, thumb TEXT);
    CREATE TABLE IF NOT EXISTS corrections(listing TEXT PRIMARY KEY REFERENCES listings,
      evidence TEXT REFERENCES reports, method TEXT NOT NULL, approved TEXT NOT NULL);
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
  function similar(a,b){
    if(!a||!b)return false;
    const x=Buffer.from(a,'base64'),y=Buffer.from(b,'base64');
    if(x.length!==768||y.length!==768)return false;
    return x.reduce((sum,v,i)=>sum+Math.abs(v-y[i]),0)/x.length<5;
  }
  function blocked(hash,thumb){
    return Boolean(get('SELECT 1 FROM reported_photos WHERE photo=?',hash)||
      get("SELECT 1 FROM evidence WHERE photo=? AND kind='report'",hash)||
      (thumb&&all('SELECT thumb FROM reported_photos UNION ALL SELECT thumb FROM report_checks').some(r=>similar(r.thumb,thumb))));
  }
  function checkPhoto(hash,thumb){
    requireValue(!blocked(hash,thumb),'Choose a new kitchen photo. Reported photos cannot be reused. Diner photos need both permissions.',409);
  }
  function dinerSource(report,listing,dish){
    const source=get(`SELECT e.photo FROM report_checks c JOIN evidence e ON e.id=c.evidence
      JOIN orders o ON o.id=e.ticket WHERE e.id=? AND c.reuse=1 AND o.listing=? AND o.dish=?`,text(report,40),listing,dish);
    requireValue(source,'This diner did not allow menu use for this listing.',403);
    return source.photo;
  }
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
    const now=clock(),since=new Date(now-30*86400000).toISOString(),until=new Date(now).toISOString();
    const orders = diner ? [] : all('SELECT * FROM orders ORDER BY rowid DESC');
    const listings = all('SELECT * FROM listings ORDER BY version DESC');
    const evidence = diner ? [] : all('SELECT e.*,r.category,r.shared,r.reply,r.resolved,c.reuse,c.verified,c.missing FROM evidence e LEFT JOIN reports r ON r.evidence=e.id LEFT JOIN report_checks c ON c.evidence=e.id ORDER BY e.rowid DESC').map(row => ({...row, missing:JSON.parse(row.missing),result: JSON.parse(row.result)}));
    return all('SELECT id,restaurant,name,description FROM dishes ORDER BY rowid DESC').map(dish => {
      const versions = listings.filter(item => item.dish === dish.id);
      const score = deliveries.score(dish.id);
      const current = versions[0];
      const inspection = JSON.parse(get('SELECT details FROM inspections WHERE listing=?',current.id)?.details ?? 'null');
      const declarations=JSON.parse(get('SELECT items FROM declarations WHERE listing=?',current.id)?.items??'[]');
      const items=inspection?.items??declarations;
      const size = inspection ? inspection.portion.promised+' '+(inspection.portion.promised===1&&inspection.portion.unit==='pieces'?'piece':inspection.portion.unit) : '';
      const reports=get("SELECT count(*) AS n FROM orders o JOIN evidence e ON e.ticket=o.id WHERE o.listing=? AND e.kind='report'",current.id).n;
      const buyers=deliveries.recentConcerns(dish.id,current.id);
      const due=reports>0||buyers>0||items.some(i=>i.answer==='excluded')||Boolean(get('SELECT 1 FROM reported_photos WHERE photo=?',current.photo));
      if (diner) return {...dish, size, score, photoPending:due, servingChecked:Boolean(inspection),
        included:items.filter(i=>i.answer==='included').map(i=>i.label),
        excluded:items.filter(i=>i.answer==='excluded').map(i=>i.label),
        unseen:inspection?.items?.filter(i=>i.answer==='included'&&!i.seen.length).map(i=>i.label)??[],
        weightSource:inspection?.portion.unit==='g'?(inspection.weightEvidence?'photos':'legacy'):null,
        current: { id: current.id, photo: current.photo, version: current.version }};
      const history = orders.filter(row => row.dish === dish.id).map(row => ({
        ...row, evidence: evidence.filter(item => item.ticket === row.id)
      }));
      // Counts survive photo changes, while a correction clears only the current request.
      const recent=history.flatMap(o=>o.evidence.filter(e=>e.kind==='report'&&e.created>=since&&e.created<=until));
      const recheck={reports,buyers,due,recent:recent.length,verified:recent.filter(e=>e.verified).length,
        flagged:recent.filter(e=>e.missing?.length).length};
      return {...dish, size, inspection, declarations, recheck, score, current, versions, orders: history,packing:packing.summary(dish.id,current.id)};
    });
  }
  function feed() {
    return all(`SELECT e.id,e.created,e.note,e.photo,e.result,r.category,r.reply,r.resolved,c.verified,c.missing,
      l.photo AS menu,d.restaurant,d.name,d.id AS dish FROM reports r LEFT JOIN report_checks c ON c.evidence=r.evidence JOIN evidence e ON e.id=r.evidence
      JOIN orders o ON o.id=e.ticket JOIN listings l ON l.id=o.listing JOIN dishes d ON d.id=o.dish
      WHERE r.shared=1 AND e.kind='report' ORDER BY e.rowid DESC`).map(({result,...row})=>({
        ...row, missing:JSON.parse(row.missing), findings:JSON.parse(result).alerts.filter(a=>['bowl','ingredient','count'].includes(a.kind)).map(a=>a.label)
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
    checkPhoto(photoId,input.thumb);
    if(previous&&deliveries.recentConcerns(input.dish,previous.id))requireValue(previous.photo!==photoId,'Use a new serving photo.',409);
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
    if(input.action==='list'){
      requireValue(!input.dish&&!input.listing,'Use the existing dish to review its serving.');
      let items;
      try {
        const answered=input.serverItems.filter(item=>input.answers?.[item.label]!=null);
        items=reviewItems(answered,input.answers).map(({label,answer})=>({label,answer}));
        gramClaim(input.name,input.description);
      }catch(error){throw new ReviewError(400,error.message)}
      requireValue(!items.some(i=>i.answer==='excluded'),'Change the listing photo to remove items you do not serve.');
      checkPhoto(createHash('sha256').update(photo(input.photo).bytes).digest('hex'),input.thumb);
      const {dish}=mutate({action:'dish',restaurant:input.restaurant,name:input.name,description:input.description,photo:input.photo});
      const listing=active(dish).id;
      run('INSERT INTO declarations VALUES(?,?)',listing,JSON.stringify(items));
      return {dish,listing};
    }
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
    if(input.action==='correct'){
      requireValue(current.id===input.listing,'The listing changed. Refresh the menu.',409);
      requireValue(input.approve===true,'Confirm the restaurant approves this photo.');
      let picture,report=null;
      if(input.method==='diner'){
        report=text(input.report,40);
        picture=dinerSource(report,current.id,dish);
        requireValue(!get('SELECT 1 FROM reported_photos WHERE photo=?',picture),'Choose another photo.');
      }else{
        requireValue(input.method==='kitchen','Choose a kitchen or authorised diner photo.');
        picture=insertPhoto(input.photo);
        checkPhoto(picture,input.thumb);
      }
      requireValue(picture!==current.photo&&!similar(input.thumb,input.previousThumb),'Use a different photo of the real serving.',409);
      run('INSERT INTO listings VALUES(?,?,?,?,?,?)',id,dish,current.version+1,picture,now,null);
      run('INSERT INTO corrections VALUES(?,?,?,?)',id,report,input.method,now);
      return {dish,listing:id};
    }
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
        const verified=Boolean(input.receipt);
        if(verified)deliveries.receipt({action:'feedback',dish,listing,receipt:input.receipt,answer:'mismatch',
          missing:category==='Missing item',small:category==='Smaller portion'});
        requireValue(!similar(input.thumb,input.previousThumb),'Use a fresh photo of what arrived, not the listing image.',409);
        requireValue(!input.thumb||!all('SELECT thumb FROM report_checks').some(r=>similar(r.thumb,input.thumb)),
          'This delivery photo looks reused. Take a fresh photo.',409);
        run('INSERT INTO report_checks VALUES(?,?,?,?,?)',evidence,Number(input.reuse===true),Number(verified),
          JSON.stringify(input.missing??null),input.thumb??null);
        const old=get('SELECT photo FROM listings WHERE id=?',listing);
        run('INSERT INTO rejected_images VALUES(?,?) ON CONFLICT(photo) DO UPDATE SET thumb=coalesce(excluded.thumb,rejected_images.thumb)',old.photo,input.previousThumb??null);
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
  return { catalog, feed, blocked, dinerSource, checkScalePair, write: input => transaction(() => mutate(input)),
    dishName:dish=>get('SELECT name FROM dishes WHERE id=?',dish)?.name,
    listingPhoto:(dish,listing)=>get('SELECT photo FROM listings WHERE dish=? AND id=?',dish,listing)?.photo,
    reportedMeals:(dish,listing)=>all(`SELECT e.photo FROM evidence e JOIN orders o ON e.ticket=o.id
      LEFT JOIN report_checks c ON c.evidence=e.id
      WHERE o.dish=? AND o.listing=? AND e.kind='report'
      ORDER BY c.verified DESC,e.rowid DESC LIMIT 3`,dish,listing),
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
      return { id: listing.id, photo: listing.photo,
        reported:Boolean(existing&&get("SELECT 1 FROM evidence WHERE ticket=? AND kind='report'",existing.id)) };
    }
  };
}

let store;
// The example rates are separate from the receipt ledger, including in practice.
export function practiceMenu(){
  const menu=menuStore(':memory:');
  const examples=new Map();
  for(const [file,name,description,matched,count] of [
    ['sandwich','Paneer toastie','Grilled paneer, peppers and mint chutney',22,25],
    ['shake','Chocolate shake','Chocolate shake with whipped cream and chocolate curls',29,30],
    ['fries','Peri-peri fries','Seasoned fries with tomato ketchup',18,20],
    ['pizza','Margherita pizza','Tomato, fresh basil and mozzarella',24,25]
  ]){
    const bytes=readFileSync(new URL('./samples/'+file+'.jpg',import.meta.url));
    const photo={data:'data:image/jpeg;base64,'+bytes.toString('base64')};
    const ids=menu.write({action:'list',name,restaurant:'Harbour Kitchen',description,photo,serverItems:[]});
    examples.set(ids.dish,{matched,count});
  }
  return {...menu,catalog:diner=>menu.catalog(diner).map(row=>{
    const sample=examples.get(row.id);
    return sample?{...row,exampleRate:sample}:row;
  })};
}
function restartTake(){
  if(process.env.AS_ADVERTISED_REHEARSAL!=='1')throw new ReviewError(403,'Practice workspace only.');
  const fresh=practiceMenu();
  store?.close();
  store=fresh;
}
function localStore() {
  if (!store) {
    if(process.env.AS_ADVERTISED_REHEARSAL==='1')return store=practiceMenu();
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
  const practice=process.env.AS_ADVERTISED_REHEARSAL==='1';
  if(practice)res.setHeader('X-Rehearsal','1');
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
  if(practice&&input.action==='restart-take'){
    restartTake();
    return json({ready:true});
  }
  // Only the server compares the two inventories and creates the photo fingerprints.
  delete input.thumb;delete input.previousThumb;
  const storedPhoto=hash=>{
    const saved=hash&&store.image(hash);
    requireValue(saved,'The original listing was not found.',404);
    return {data:'data:'+saved.mime+';base64,'+Buffer.from(saved.data).toString('base64')};
  };
  async function checkAgainstDelivery(items){
    if(!burgerHints(items))return;
    for(const row of store.reportedMeals(text(input.dish,40),text(input.listing,40))){
      const meal=await inventory(storedPhoto(row.photo));
      const flags=burgerDifferences(items,meal);
      if(flags?.length)throw new ReviewError(422,'Replacement on hold. '+flags.map(f=>f.label+' — '+f.detail).join(' '));
    }
  }
  if(input.action==='report'){
    input.missing=null;
    let flags=null;
    const original=storedPhoto(store.listingPhoto(text(input.dish,40),text(input.listing,40)));
    try{
      const menu=await inventory(original),actual=await inventory(input.photo);
      input.previousThumb=thumbOf(menu);input.thumb=thumbOf(actual);
      flags=burgerDifferences(menu,actual);
      input.missing=flags?.map(f=>f.label)??menu.filter(item=>!actual.some(other=>other.label===item.label&&
        (other.count??1)>=(item.count??1))).map(item=>item.label);
    }catch(error){if(error.status!==503&&error.status!==429)throw error}
    return json({...store.write(input),flags});
  }
  if(input.action==='correct'||input.action==='preview-correction'){
    const preview=input.action==='preview-correction';
    if(!preview)requireValue(input.approve===true,'Confirm the restaurant approves this photo.');
    const original=storedPhoto(store.listingPhoto(text(input.dish,40),text(input.listing,40)));
    const proposed=input.method==='diner'?storedPhoto(store.dinerSource(input.report,input.listing,input.dish)):input.photo;
    const menu=await inventory(original),actual=await inventory(proposed);
    input.previousThumb=thumbOf(menu);input.thumb=thumbOf(actual);
    requireValue(hasFoodScene(actual)||actual.length>0,'No clear food detected. Try a closer, well-lit photo.',422);
    if(input.method==='kitchen'){
      requireValue(!store.blocked(createHash('sha256').update(photo(proposed).bytes).digest('hex'),input.thumb),
        'Choose a new kitchen photo. Reported ads are blocked. Diner photos require permission.',409);
      await checkAgainstDelivery(actual);
    }
    await checkReplacement(original,proposed,store.dishName(input.dish));
    if(preview)return json({ready:true});
    return json(store.write(input));
  }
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
  if(input.action==='ingredients'){
    const items=await inventory(input.photo),thumb=thumbOf(items);
    const hash=createHash('sha256').update(photo(input.photo).bytes).digest('hex');
    return json({items:input.listingOnly===true?suggestions(items):items,blocked:store.blocked(hash,thumb),burger:input.burgerReview===true?burgerHints(items):undefined});
  }
  if(input.action==='list'){
    // A menu-only listing records merchant declarations, never an inspection.
    const original=await inventory(input.photo);
    input.serverItems=suggestions(original);
    input.thumb=thumbOf(original);
    return json(store.write(input));
  }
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
    const proposed=await inventory(input.photo);
    input.thumb=thumbOf(proposed);
    if(input.dish)await checkAgainstDelivery(proposed);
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
