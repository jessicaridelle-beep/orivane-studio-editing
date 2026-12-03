import { validateProject } from './model.js';
const header = 'ORIVANE1';
export const demoURLs = { night:'./assets/night.jpg', sound:'./assets/after-hours.wav', 'city-motion':'./assets/city-motion.webm' };
const db = new Promise((resolve,reject)=>{
  const request=indexedDB.open('orivane-studio',1);
  request.onupgradeneeded=()=>{request.result.createObjectStore('projects',{keyPath:'id'});request.result.createObjectStore('media');};
  request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(request.error);
});
async function use(name,mode,write){
  const database=await db;
  return new Promise((resolve,reject)=>{
    const tx=database.transaction(name,mode);
    const result=write(tx.objectStore(name));
    tx.oncomplete=()=>resolve(result.result);
    tx.onerror=()=>reject(tx.error);tx.onabort=()=>reject(tx.error??new Error('Storage update cancelled.'));
  });
}
export const putProject = p=>use('projects','readwrite',s=>s.put(p));
export const projects = ()=>use('projects','readonly',s=>s.getAll());
export const getBlob = key=>use('media','readonly',s=>s.get(key));
export const putBlob = (key,blob)=>use('media','readwrite',s=>s.put(blob,key));
export const dropBlob = key=>use('media','readwrite',s=>s.delete(key));
export async function blobFor(media){
  if(media.demo){const r=await fetch(demoURLs[media.demo]);if(!r.ok)throw new Error('Sample media is unavailable.');return r.blob();}
  return getBlob(media.id);
}

export async function packageProject(project){
  const files=[],parts=[];
  for(const media of project.media){
    if(media.demo) continue;
    const blob=await blobFor(media);
    if(!blob)continue;
    files.push({id:media.id,bytes:blob.size,type:blob.type});
    parts.push(blob);
  }
  const bytes=new TextEncoder().encode(JSON.stringify({project,files}));
  const size=new Uint8Array(4);new DataView(size.buffer).setUint32(0,bytes.length,true);
  return new Blob([header,size,bytes,...parts],{type:'application/octet-stream'});
}
export async function openPackage(file){
  if(await file.slice(0,8).text()!==header){
    if(file.size>5_000_000)throw new Error('Project metadata exceeds 5 MB.');
    return {project:validateProject(JSON.parse(await file.text())),blobs:[]};
  }
  if(file.size<14)throw new Error('Incomplete project package.');
  const size=new DataView(await file.slice(8,12).arrayBuffer()).getUint32(0,true);
  if(size>5_000_000||size>file.size-12)throw new Error('Invalid project manifest.');
  const manifest=JSON.parse(await file.slice(12,12+size).text());
  const project=validateProject(manifest.project);
  const bytes=manifest.files;
  const ids=new Set(project.media.filter(m=>!m.demo).map(m=>m.id));
  if(!Array.isArray(bytes)||bytes.length>ids.size||new Set(bytes.map(x=>x?.id)).size!==bytes.length)throw new Error('Invalid project media list.');
  let at=12+size;
  const blobs=bytes.map(item=>{
    if(!item||!ids.has(item.id)||!Number.isSafeInteger(item.bytes)||item.bytes<=0||item.bytes+at>file.size||typeof item.type!=='string')throw new Error('Invalid embedded media.');
    const blob=file.slice(at,at+item.bytes,item.type);
    at+=item.bytes;
    return [item.id,blob];
  });
  if(at!==file.size)throw new Error('Unexpected contents at the end of the project.');
  return {project,blobs};
}
