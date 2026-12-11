const CACHE='orivane-v2.0.0';
const FILES=['./index.html','./style.css','./manifest.webmanifest','./src/model.js','./src/compositor.js','./src/audio.js','./src/storage.js','./src/preview.js','./src/app.js','./src/inspector.js','./src/planner.js','./src/analysis.js','./src/ai-tools.js','./src/ai-provider.js','./src/nexus-stream.js','./src/ai-panel.js','./src/ai-context.js','./src/ai-request.js','./src/export-worker.js','./src/subtitles.js','./src/studio-v2.js','./src/media-tools.js','./src/grade.js','./vendor/mediabunny.min.mjs','./assets/icon.png','./assets/icon-192.png','./assets/night.jpg','./assets/city-motion.webm','./assets/after-hours.wav'];
const scope=self.registration.scope;
// Owner-only deployments enforce access online. Leave their requests and credentials to the browser.
const privateHost=new URL(scope).hostname.endsWith('.chatgpt.site');
const assets=new Set(FILES.slice(1).map(path=>new URL(path,scope).href));
self.addEventListener('install',event=>event.waitUntil((async()=>{
  if(!privateHost){
    const cache=await caches.open(CACHE);
    await Promise.allSettled(FILES.map(async path=>{
      const request=new Request(new URL(path,scope),{credentials:'same-origin',cache:'reload',redirect:'error'});
      const response=await fetch(request);
      if(response.ok)await cache.put(request,response);
    }));
  }
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('orivane-')&&(privateHost||key!==CACHE))await caches.delete(key);
  await self.clients.claim();
  if(privateHost)await self.registration.unregister();
})()));
self.addEventListener('fetch',event=>{
  const {request}=event;
  if(privateHost||request.method!=='GET'||!request.url.startsWith(scope))return;
  if(request.mode==='navigate'){
    event.respondWith(fetch(request).catch(async()=>await caches.match(new URL('index.html',scope).href)||Response.error()));
    return;
  }
  if(!assets.has(request.url))return;
  event.respondWith((async()=>{
    const cache=await caches.open(CACHE), cached=await cache.match(request.url);
    const range=request.headers.get('range');
    if(range){
      if(!cached)return fetch(request);
      const m=/^bytes=(\d+)-(\d*)$/.exec(range);
      if(!m)return fetch(request);
      const blob=await cached.blob(), start=Number(m[1]),end=m[2]?Math.min(Number(m[2]),blob.size-1):blob.size-1;
      if(start>end||start>=blob.size)return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+blob.size}});
      return new Response(blob.slice(start,end+1),{status:206,headers:{'Content-Type':blob.type,'Accept-Ranges':'bytes','Content-Length':String(end-start+1),'Content-Range':'bytes '+start+'-'+end+'/'+blob.size}});
    }
    if(cached)return cached;
    const response=await fetch(request);
    if(response.ok&&!response.redirected)await cache.put(request,response.clone()).catch(()=>{});
    return response;
  })());
});
