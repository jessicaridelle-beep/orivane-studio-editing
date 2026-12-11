export const KIO_URL='https://jessicaridelle-beep.github.io/Nexus-ai/voice/';
export const KIO_ORIGIN=new URL(KIO_URL).origin;
export const MAX_KIO_BYTES=32*1024*1024;
export function validToken(token){return typeof token==='string'&&/^[0-9a-f-]{36}$/i.test(token);}
export async function validateKioAudio(data,token){
 if(data?.type!=='KIO_AUDIO'||!validToken(token)||data.token!==token||!(data.blob instanceof Blob)||data.blob.type!=='audio/wav'||data.blob.size<46||data.blob.size>MAX_KIO_BYTES)throw Error('Invalid KIO WAV package.');
 const name=String(data.filename||'').slice(0,100);if(!/^kio-[a-z0-9_-]+\.wav$/i.test(name))throw Error('Invalid KIO filename.');
 const header=new Uint8Array(await data.blob.slice(0,44).arrayBuffer()),v=new DataView(header.buffer);
 const str=(n,l)=>String.fromCharCode(...header.slice(n,n+l));
 if(str(0,4)!=='RIFF'||str(8,4)!=='WAVE'||str(12,4)!=='fmt '||str(36,4)!=='data'||v.getUint16(20,true)!==1||v.getUint16(22,true)!==1||v.getUint16(34,true)!==16||v.getUint32(40,true)!==data.blob.size-44)throw Error('KIO audio must be mono PCM WAV.');
 return {name,blob:data.blob};
}
export function bindKioImport(importAudio,status){
 const token=new URL(location.href).searchParams.get('kio'),opener=window.opener;
 if(!validToken(token)||!opener)return;
 let busy=false,ended=false;const reply=type=>opener.postMessage({type,token},KIO_ORIGIN);
 const finish=type=>{if(ended)return;ended=true;clearTimeout(timer);window.removeEventListener('message',receive);reply(type);}; 
 async function receive(event){
  if(event.origin!==KIO_ORIGIN||event.source!==opener||event.data?.token!==token||event.data?.type!=='KIO_AUDIO'||busy||ended)return;busy=true;
  try{const {name,blob}=await validateKioAudio(event.data,token);if(!window.confirm('Import '+name+' from KIO Voice into the current project at the playhead?')){status('KIO import declined');finish('KIO_DECLINED');return;}await importAudio(new File([blob],name,{type:'audio/wav'}));finish('KIO_IMPORTED');}
  catch(e){status(e.message);finish('KIO_DECLINED');}
 }
 const timer=setTimeout(()=>finish('KIO_DECLINED'),60000);window.addEventListener('message',receive);reply('KIO_READY');
}
