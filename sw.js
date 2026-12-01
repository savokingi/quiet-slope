const PREFIX = 'quiet-slope:' + self.registration.scope + ':';
const CACHE = PREFIX + 'v21';
const FILES = ['./','./index.html','./game.js','./scene.js','./snow.js','./snow-renderer.js','./rider.js','./rider-pose.js','./air-motion.js','./tricks.js','./collision.js','./crash-motion.js','./obstacles.js','./terrain.js','./physics.js','./viewport.js','./input.js','./audio.js','./progression.js','./ghost.js','./platform.js','./styles.css','./manifest.webmanifest','./icons/icon.svg','./icons/icon-192.png','./icons/icon-512.png'];
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(FILES.map(path=>new Request(new URL(path,self.registration.scope),{cache:'reload'})))).then(()=>self.skipWaiting())));
self.addEventListener('activate',event=>event.waitUntil(caches.keys().then(keys=>Promise.all(keys.filter(k=>k.startsWith(PREFIX)&&k!==CACHE).map(k=>caches.delete(k)))).then(()=>self.clients.claim())));
self.addEventListener('fetch',event=>{
  if(event.request.method!=='GET'||new URL(event.request.url).origin!==self.location.origin)return;
  const request=event.request.mode==='navigate'?new Request(event.request,{cache:'no-cache'}):event.request;
  event.respondWith(fetch(request).then(response=>{
    if(response.ok){const copy=response.clone();event.waitUntil(caches.open(CACHE).then(cache=>cache.put(event.request,copy)));}
    return response;
  }).catch(async()=>{
    const saved=await caches.match(event.request);if(saved)return saved;
    if(event.request.mode==='navigate')return caches.match(new URL('./index.html',self.registration.scope));
    return Response.error();
  }));
});
