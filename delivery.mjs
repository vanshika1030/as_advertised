import { createHash, createPublicKey, verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { ReviewError } from './review-state.mjs';

const DAY = 86_400_000;
const policy = { days: 90, minBuyers: 10, minCoverage: 20, freshnessDays: 14 };
const digest = value => createHash('sha256').update(value).digest('hex');
const isHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function requireThat(ok, status, message) {
  if (!ok) throw new ReviewError(status, message);
}

export function providerKey() {
  const path = process.env.AS_ADVERTISED_DELIVERY_KEY;
  if (!path) return null;
  const key = createPublicKey(readFileSync(path, 'utf8'));
  if (key.asymmetricKeyType !== 'ed25519') throw new Error('Expected an Ed25519 public key.');
  return key;
}

// Estimate sampling uncertainty for the responding accounts only.
function interval(matches, n) {
  const z = 1.96, p = matches / n, denominator = 1 + z*z/n;
  const center = (p + z*z/(2*n))/denominator;
  const width = z*Math.sqrt((p*(1-p)+z*z/(4*n))/n)/denominator;
  return [Math.max(0, Math.floor(100*(center-width))), Math.min(100, Math.ceil(100*(center+width)))];
}

function rate(rows, now, enabled) {
  const buyers = new Set(), responses = new Map();
  let latest = 0;
  for (const row of rows) {
    buyers.add(row.buyer);
    latest = Math.max(latest, row.delivered);
    if (row.answer !== 'match' && row.answer !== 'mismatch') continue;
    // Order by delivery time, never by which survey was filled in last.
    if (!responses.has(row.buyer) || row.delivered > responses.get(row.buyer).delivered) {
      responses.set(row.buyer, row);
    }
  }
  const count = responses.size;
  const matches = [...responses.values()].filter(row => row.answer === 'match').length;
  const eligible = buyers.size;
  const coverage = eligible ? Math.floor(100*count/eligible) : 0;
  const state = !enabled ? 'offline' : latest && latest < now-policy.freshnessDays*DAY ? 'stale'
    : count < policy.minBuyers ? 'collecting' : coverage < policy.minCoverage ? 'low-coverage' : 'published';
  const publish = state === 'published';
  return { ...policy, state, eligible, count, coverage,
    matched: publish ? matches : null,
    percent: publish ? Math.round(100*matches/count) : null,
    interval: publish ? interval(matches, count) : null };
}

export function deliveryLedger(db, key, clock = Date.now) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS receipt_issues(receipt TEXT PRIMARY KEY, missing INTEGER, small INTEGER);
    CREATE TABLE IF NOT EXISTS provider_identity(
      id INTEGER PRIMARY KEY CHECK(id=1), fingerprint TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS provider_items(
      dish TEXT PRIMARY KEY REFERENCES dishes, item TEXT UNIQUE NOT NULL
    );
    CREATE TABLE IF NOT EXISTS deliveries(
      purchase TEXT NOT NULL, dish TEXT NOT NULL REFERENCES provider_items,
      listing TEXT NOT NULL REFERENCES listings, buyer TEXT NOT NULL,
      delivered INTEGER NOT NULL, receipt TEXT NOT NULL UNIQUE,
      answer TEXT CHECK(answer IN ('match','mismatch','unsure')), answered INTEGER,
      PRIMARY KEY(purchase,dish)
    );
    CREATE INDEX IF NOT EXISTS delivered_by_dish ON deliveries(dish,delivered);
  `);
  const get = (sql, ...args) => db.prepare(sql).get(...args);
  const fingerprint = key && digest(key.export({ format: 'der', type: 'spki' }));
  function trusted() {
    const pinned = get('SELECT fingerprint FROM provider_identity WHERE id=1');
    return Boolean(key && (!pinned || pinned.fingerprint === fingerprint));
  }
  function enabled() {
    requireThat(trusted(), 503, 'The delivery provider is unavailable or its key has changed.');
  }
  function signedEvent(envelope) {
    enabled();
    const { payload, signature } = envelope;
    requireThat(typeof payload === 'string' && payload.length <= 2048 &&
      typeof signature === 'string' && /^[A-Za-z0-9_-]{86}$/.test(signature) &&
      verify(null, Buffer.from(payload), key, Buffer.from(signature, 'base64url')),
      403, 'Delivery signature rejected.');
    let event;
    try { event = JSON.parse(payload); } catch { throw new ReviewError(400, 'Invalid delivery.'); }
    db.prepare('INSERT OR IGNORE INTO provider_identity VALUES(1,?)').run(fingerprint);
    return event;
  }
  function register(envelope) {
    const event=signedEvent(envelope);
    requireThat(event?.type === 'as-advertised.delivered.v1', 400, 'Expected a delivered order.');
    const { purchase, dish, listing, photo, buyer, item, ordered, delivered, receipt } = event;
    requireThat([purchase, buyer, item, photo, receipt].every(isHash) &&
      [dish,listing].every(id => typeof id === 'string' && /^[a-f0-9-]{36}$/.test(id)) &&
      Number.isSafeInteger(ordered) && Number.isSafeInteger(delivered) && ordered <= delivered,
      400, 'Invalid delivery fields.');
    const version = get('SELECT * FROM listings WHERE dish=? AND id=? AND photo=?', dish, listing, photo);
    const next = version && get('SELECT created FROM listings WHERE dish=? AND version=?', dish, version.version+1);
    requireThat(version && Date.parse(version.created) <= ordered && (!next || ordered < Date.parse(next.created)),
      400, 'Unknown photo at checkout.');
    const mapping = get('SELECT * FROM provider_items WHERE dish=? OR item=?', dish, item);
    requireThat(!mapping || (mapping.item === item && mapping.dish === dish), 409, 'Catalog mapping conflict.');
    const prior = get('SELECT * FROM deliveries WHERE purchase=? AND dish=?', purchase, dish);
    if (prior) {
      requireThat(prior.listing === listing && prior.buyer === buyer && prior.receipt === receipt &&
        prior.delivered === delivered, 409, 'Delivery already registered with different details.');
      return { registered: true, duplicate: true };
    }
    const now = clock();
    requireThat(delivered <= now && delivered >= now-DAY, 400, 'Delivery outside registration window.');
    requireThat(!get('SELECT 1 FROM deliveries WHERE receipt=?', receipt), 409, 'Receipt already registered.');
    if (!mapping) db.prepare('INSERT INTO provider_items VALUES(?,?)').run(dish, item);
    db.prepare('INSERT INTO deliveries(purchase,dish,listing,buyer,delivered,receipt) VALUES(?,?,?,?,?,?)')
      .run(purchase,dish,listing,buyer,delivered,receipt);
    return { registered: true, duplicate: false };
  }

  function receipt(input) {
    enabled();
    const code = input.receipt;
    const valid = typeof code === 'string' && /^[A-Za-z0-9_-]{43}$/.test(code);
    const row = valid && get(`SELECT d.dish,d.listing,l.photo,d.receipt,d.delivered
      FROM deliveries d JOIN listings l ON d.listing=l.id WHERE receipt=? AND answer IS NULL`, digest(code));
    const now = clock();
    requireThat(row && row.delivered <= now && row.delivered + 7*DAY > now, 403,
      'This receipt is invalid, already used or older than seven days.');
    if (input.action === 'receipt') return { dish: row.dish, listing: row.listing, photo: row.photo };
    requireThat(input.action === 'feedback' && input.dish === row.dish && input.listing === row.listing &&
      ['match','mismatch','unsure'].includes(input.answer), 400, 'Choose a response for the original listing.');
    const saved = db.prepare('UPDATE deliveries SET answer=?,answered=? WHERE receipt=? AND answer IS NULL')
      .run(input.answer, now, row.receipt);
    requireThat(saved.changes === 1, 409, 'Receipt already used.');
    db.prepare('INSERT INTO receipt_issues VALUES(?,?,?)').run(row.receipt,Number(input.missing===true),Number(input.small===true));
    return { saved: true };
  }
  function recentConcerns(dish,listing=null) {
    if(!trusted())return 0;
    return get(`SELECT count(DISTINCT buyer) AS n FROM deliveries d
      LEFT JOIN receipt_issues r ON d.receipt=r.receipt WHERE d.dish=? AND delivered>=?
      AND (? IS NULL OR d.listing=?)
      AND (d.answer='mismatch' OR r.missing=1 OR r.small=1)`,dish,clock()-30*DAY,listing,listing).n;
  }
  function score(dish) {
    const now = clock();
    const available = trusted();
    const rows = !available ? [] : db.prepare(`SELECT buyer,delivered,answer FROM deliveries
      WHERE dish=? AND delivered BETWEEN ? AND ? ORDER BY delivered DESC,purchase ASC`)
      .all(dish, now-policy.days*DAY, now);
    return rate(rows, now, available);
  }
  return { register, receipt, score, signedEvent, recentConcerns };
}

