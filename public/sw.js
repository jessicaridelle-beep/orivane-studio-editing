const CACHE='orivane-v1.1.0';
const FILES=['./index.html','./style.css','./manifest.webmanifest','./src/model.js','./src/compositor.js','./src/audio.js','./src/storage.js','./src/preview.js','./src/app.js','./src/inspector.js','./src/planner.js','./src/analysis.js','./src/ai-tools.js','./src/ai-provider.js','./src/ai-panel.js','./src/ai-context.js','./src/export-worker.js','./src/subtitles.js','./vendor/mediabunny.min.mjs','./assets/icon.png','./assets/icon-192.png','./assets/night.jpg','./assets/city-motion.webm','./assets/after-hours.wav'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES)).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith('orivane-')&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET'||!event.request.url.startsWith(self.registration.scope))return;
  if(event.request.headers.has('range')){
    event.respondWith((async()=>{
      const cached=await caches.match(event.request.url);
      if(!cached)return fetch(event.request);
      const m=/^bytes=(\d+)-(\d*)$/.exec(event.request.headers.get('range'));
      if(!m)return fetch(event.request);
      const blob=await cached.blob(),start=Number(m[1]),end=m[2]?Math.min(Number(m[2]),blob.size-1):blob.size-1;
      if(start> end||start>=blob.size)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+blob.size}});
      return new Response(blob.slice(start,end+1),{status:206,headers:{'Content-Type':blob.type,'Accept-Ranges':'bytes','Content-Length':String(end-start+1),'Content-Range':'bytes '+start+'-'+end+'/'+blob.size}});
    })());
    return;
  }
  if(event.request.mode==='navigate'){
    event.respondWith(fetch(event.request).catch(()=>caches.match(new URL('index.html',self.registration.scope).href)));
    return;
  }
  event.respondWith(caches.match(event.request).then(response=>response??fetch(event.request)));
});
