import { createReadStream } from 'node:fs';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { handleVision, visionStatus } from './vision.mjs';
import { handleReviews } from './review-api.mjs';
import { menuApi } from './menu-api.mjs';

const port = Number(process.env.PORT || 4173);
const address = '127.0.0.1';
const origin = `http://${address}:${port}`;
const localGallery = ['shore','thali','sugarcane','music','street'].every(name =>
  existsSync(new URL('./public/goa/' + name + '.png', import.meta.url)));
const files = new Map([
  ['/gallery.mjs', [localGallery ? 'public/gallery-goa.mjs' : 'public/gallery.mjs','text/javascript; charset=utf-8']],
  ['/', ['public/menu.html', 'text/html; charset=utf-8']],
  ['/merchant', ['public/menu.html', 'text/html; charset=utf-8']],
  ['/check', ['public/menu.html', 'text/html; charset=utf-8']],
  ['/feed-examples.mjs',['public/feed-examples.mjs','text/javascript; charset=utf-8']],
  ...Array.from({length:8},(_,i)=>['/feed/'+i+'.jpg',['public/feed/'+i+'.jpg','image/jpeg']]),
  ['/demo', ['public/pair.html','text/html; charset=utf-8']],
  ['/cheeseburger', ['public/burger.html','text/html; charset=utf-8']],
  ['/burger.css', ['public/burger.css','text/css; charset=utf-8']],
  ...['burger','burger-state'].map(name=>['/'+name+'.mjs',['public/'+name+'.mjs','text/javascript; charset=utf-8']]),
  ['/demo/replacement.png', ['samples/demo/replacement.png','image/png']],
  ['/demo/burger.json', ['samples/demo/burger.json','application/json']],
  ['/pair.css', ['public/pair.css','text/css; charset=utf-8']],
  ...['pair','pair-state'].map(name=>['/'+name+'.mjs',['public/'+name+'.mjs','text/javascript; charset=utf-8']]),
  ['/demo/ad.jpg', ['samples/demo/ad.jpg','image/jpeg']],
  ['/demo/meal.png', ['samples/demo/meal.png','image/png']],
  ['/demo/results.json', ['samples/demo/results.json','application/json']],
  ...['intake','claims','community'].map(name=>['/'+name+'.mjs',['public/'+name+'.mjs','text/javascript; charset=utf-8']]),
  ['/brand.css', ['public/brand.css','text/css; charset=utf-8']],
  ['/plate.svg', ['public/plate.svg','image/svg+xml']],
  ...['shore','thali','sugarcane','music','street'].map(id => [`/goa/${id}.png`, [`public/goa/${id}.png`, 'image/png']]),
  ['/diner', ['public/menu.html', 'text/html; charset=utf-8']],
  ['/menu.css', ['public/menu.css', 'text/css; charset=utf-8']],
  ['/menu.mjs', ['public/menu.mjs', 'text/javascript; charset=utf-8']],
  ['/reviews', ['public/desk.html', 'text/html; charset=utf-8']],
  ['/studio', ['public/workflow.html', 'text/html; charset=utf-8']],
  ['/desk.css', ['public/desk.css', 'text/css; charset=utf-8']],
  ['/desk.mjs', ['public/desk.mjs', 'text/javascript; charset=utf-8']],
  ['/lab', ['public/index.html', 'text/html; charset=utf-8']],
  ['/workflow.css', ['public/workflow.css', 'text/css; charset=utf-8']],
  ['/workflow.mjs', ['public/workflow.mjs', 'text/javascript; charset=utf-8']],
  ['/check.mjs', ['public/check.mjs', 'text/javascript; charset=utf-8']],
  ['/food-details.mjs', ['public/food-details.mjs', 'text/javascript; charset=utf-8']],
  ['/workspace-demo.mjs', ['public/workspace-demo.mjs', 'text/javascript; charset=utf-8']],
  ['/sample-meal.png', ['public/sample-meal.png', 'image/png']],
  ['/style.css', ['public/style.css', 'text/css; charset=utf-8']],
  ...['app', 'audit', 'images', 'demo'].map(name => [`/${name}.mjs`, [`public/${name}.mjs`, 'text/javascript; charset=utf-8']]),
  ['/detector-worker.js', ['public/detector-worker.js', 'text/javascript; charset=utf-8']],
  ['/vendor/tf.min.js', ['node_modules/@tensorflow/tfjs/dist/tf.min.js', 'text/javascript; charset=utf-8']],
  ['/vendor/coco-ssd.min.js', ['node_modules/@tensorflow-models/coco-ssd/dist/coco-ssd.min.js', 'text/javascript; charset=utf-8']],
  ['/model/model.json', ['.model/model.json', 'application/json']]
]);

function sendJson(res, status, value) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(value));
}

const server = createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
  if (req.headers.host !== `${address}:${port}` && req.headers.host !== `localhost:${port}`) {
    return sendJson(res, 403, { error: 'This application accepts loopback requests only.' });
  }

  const { pathname } = new URL(req.url, origin);
  res.setHeader('Content-Security-Policy', pathname === '/detector-worker.js' ?
    "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'self'" :
    "default-src 'none'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
  try {
    if (pathname === '/api/menu' || pathname.startsWith('/api/menu/')) {
      return await menuApi(req, res, pathname, [origin, `http://localhost:${port}`]);
    }
    if (pathname === '/api/reviews' || pathname.startsWith('/api/reviews/')) {
      return await handleReviews(req, res, pathname, [origin, `http://localhost:${port}`]);
    }
    if (req.method === 'GET' && pathname === '/api/vision/status') {
      return sendJson(res, 200, await visionStatus());
    }
    if (req.method === 'POST' && pathname === '/api/vision/review') {
      const allowedOrigins = [origin, `http://localhost:${port}`];
      if (!allowedOrigins.includes(req.headers.origin) || !req.headers['content-type']?.startsWith('application/json')) {
        return sendJson(res, 403, { error: 'Open the local app to run an image review.' });
      }
      let length = 0;
      const chunks = [];
      for await (const chunk of req) {
        length += chunk.length;
        if (length > 3_000_000) return sendJson(res, 413, { error: 'The model input is too large.' });
        chunks.push(chunk);
      }
      let payload;
      try { payload = JSON.parse(Buffer.concat(chunks)); }
      catch { return sendJson(res, 400, { error: 'The model input must be valid JSON.' }); }
      return sendJson(res, 200, await handleVision(payload));
    }
    if (!['GET', 'HEAD'].includes(req.method)) return sendJson(res, 405, { error: 'Method unavailable.' });

    const shard = /^\/model\/(group\d+-shard\d+of\d+(?:\.bin)?)$/.exec(pathname);
    const entry = files.get(pathname) || (shard && [`.model/${shard[1]}`, 'application/octet-stream']);
    if (!entry) return sendJson(res, 404, { error: 'File unavailable.' });
    const path = fileURLToPath(new URL(entry[0], import.meta.url));
    const info = await stat(path);
    if(pathname.startsWith('/demo/'))res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    res.writeHead(200, { 'Content-Type': entry[1], 'Content-Length': info.size, 'Cache-Control': pathname.startsWith('/demo/')?'no-store':'no-cache' });
    if (req.method === 'HEAD') return res.end();
    createReadStream(path).on('error', () => res.destroy()).pipe(res);
  } catch (error) {
    const status = error.status || (error.code === 'ENOENT' ? 404 : 500);
    sendJson(res, status, { error: status === 500 ? 'Local processing failed.' : error.status ? error.message : 'Local file unavailable.' });
  }
});

server.listen(port, address, () => console.log(`As Advertised?  ${origin}`));
