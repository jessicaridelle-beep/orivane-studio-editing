import {bindKioImport,KIO_URL} from './kio-bridge.js';
import { available, clamp, clip, defaults, editable, effects, end, History, id, length, project, snap, split, timecode, trim, validateProject } from './model.js';
import { blobFor, demoURLs, getBlob, openPackage, packageProject, projects, putBlob, putProject } from './storage.js';
import { inspect, identify, Preview } from './preview.js';
import { btn, createInspector, el, select } from './inspector.js';
import { createAiPanel } from './ai-panel.js';
import { verifyTimeline } from './ai-tools.js';
import { formatSubtitles, parseSubtitles } from './subtitles.js';

const $=id=>document.getElementById(id);
let history, preview, selected=null, tab='media', projectCache=[], inputTarget=null, clipboard, snapOn=true, saveTimer, beforeId;
let filter='', folder='', gradedPreview=null, aiExport=null;
const aiCounts={analysis_complete:0,plan_checked:0,plan_applied:0,canceled:0,failed:0};
const visibleLog=[];
let persist=Promise.resolve(), lastSaved='', previewAt=0;
let worker, exportWorker, requestNumber=0, exportState;
const queued=new Map();
const px=()=>$('zoom').valueAsNumber;
const p=()=>history.project;
const clipAt=()=>p().clips.find(c=>c.id===selected);
const demoThumb='./assets/night.jpg';
const status=(message,stage='Editor')=>{
  $('status').textContent=message;
  visibleLog.push(new Date().toLocaleTimeString()+' '+stage+' · '+message);
  if(visibleLog.length>45)visibleLog.shift();
  if($('debug-dialog').open)diagnose();
};
const onError=error=>status(error.message||String(error),'Error');
function run(fn){return async function(event){try{await fn(event);}catch(error){onError(error);}};}
const mediaThumb=m=>m?.demo==='night'||m?.demo==='city-motion'?demoThumb:typeof m?.thumb==='string'&&m.thumb.startsWith('data:image/jpeg;base64,')?m.thumb:'';
const demo=()=>{
  const p=project('Midnight Circuit');
  p.media.push(
    {id:'demo-motion',demo:'city-motion',name:'Shibuya Night.webm',kind:'video',folder:'',duration:12},
    {id:'demo-beat',demo:'sound',name:'After Hours.wav',kind:'audio',folder:'',duration:12,peaks:Array.from({length:240},(_,i)=>.15+.74*Math.exp(-(i%10)*.29)*(.63+(i*19%11)/30)),
      beats:Array.from({length:23},(_,i)=>(i+1)/2)},
    {id:'demo-city',demo:'night',name:'Neon Still.jpg',kind:'image',folder:'',duration:3},
  );
  p.clips.push(clip({id:'demo-title',name:'MIDNIGHT CIRCUIT',kind:'text',track:'titles',text:'MIDNIGHT CIRCUIT',start:2,duration:7,textSize:9,color:'#f0e2ff',outline:true,transition:'fade',transitionOut:'fade',props:{x:0,y:23,scale:1,rotation:0,opacity:1,anchorX:.5,anchorY:.5,blur:0,brightness:1,contrast:1,saturation:1,hue:0,volume:1,intensity:1,maskX:.5,maskY:.5}}),
    clip({id:'demo-shot',name:'Shibuya Night',kind:'video',track:'video',media:'demo-motion',duration:12,muted:true}),
    clip({id:'demo-music',name:'After Hours',kind:'audio',track:'audio',media:'demo-beat',duration:12,fadeIn:.25,fadeOut:.5}));
  return p;
};
function save(){
  clearTimeout(saveTimer);
  const snapshot=structuredClone(p());
  snapshot.updated=Date.now();
  persist=persist.catch(()=>{}).then(async()=>{
    await putProject(snapshot);
    if(p().id===snapshot.id)$('save-status').textContent='Saved locally';
    lastSaved=new Date().toLocaleTimeString();
  }).catch(error=>{if(p().id===snapshot.id)$('save-status').textContent='Save failed';onError(error);});
  return persist;
}
function schedule(){
  clearTimeout(saveTimer);
  $('save-status').textContent='Saving…';
  saveTimer=setTimeout(save,320);
}
function change(fn,{quiet=false}={}){
  gradedPreview=null;$('viewer').classList.remove('ai-previewing');
  const next=history.change(fn);
  if(selected&&!clipAt())selected=null;
  schedule();refresh(quiet);
  return next;
}
function patch(cid,fn,redraw=true){
  try{
    change(q=>{
      const c=q.clips.find(x=>x.id===cid);if(!editable(q,c))throw new Error('Unlock the track to edit.');
      fn(c);
    },{quiet:!redraw});
  }catch(error){onError(error);}
}
function undo(redo=false){
  if(!(redo?history.redo():history.undo()))return;
  gradedPreview=null;aiExport=p().aiExport??null;$('viewer').classList.remove('ai-previewing');
  if(!clipAt())selected=null;
  schedule();refresh();status(redo?'Edit restored':'Edit undone');
}
function trackFor(q,kind,target){
  const type=kind==='audio'?'audio':'visual';
  if(target){
    const t=q.tracks.find(t=>t.id===target);
    if(t&&t.type===type&&!t.locked)return t;
    throw new Error(t?.locked?'Unlock the track first.':'Drop media on a matching track.');
  }
  const exact=kind==='text'?'titles':kind==='audio'?'audio':'video';
  const t=q.tracks.find(t=>t.id===exact&&t.type===type&&!t.locked)??q.tracks.find(t=>t.type===type&&!t.locked);
  if(t)return t;
  if(q.tracks.length>=12)throw new Error('This project has twelve tracks.');
  const newTrack={id:id(),name:kind==='audio'?'Audio':'Video',type};
  type==='audio'?q.tracks.push(newTrack):q.tracks.unshift(newTrack);return newTrack;
}
function addMedia(mediaId,t=preview.t,track,extract=false){
  const m=p().media.find(o=>o.id===mediaId);
  if(!m||m.kind==='font')return;
  const kind=extract?'audio':m.kind;
  selected=change(q=>{
    const row=trackFor(q,kind,track), start=quantize(t);
    const c=clip({track:row.id,media:mediaId,name:m.name.replace(/\.[^.]+$/,''),kind,start,duration:Math.min(m.kind==='image'?4:m.duration,3600-start)});
    if(c.duration<.02)throw new Error('Clip lies beyond the one hour timeline.');
    q.clips.push(c);
    if(extract)for(const x of q.clips){if(x.id===selected&&x.kind==='video'&&x.media===mediaId){c.start=x.start;c.duration=x.duration;c.offset=x.offset;c.rate=x.rate;c.reverse=x.reverse;c.freeze=x.freeze;c.envelope=structuredClone(x.envelope);x.muted=true;}}
    return c.id;
  });
  seek(t);refresh();status(extract?'Audio extracted to its own track':m.name+' added to timeline');
}
function addText(value='Your text',start=preview.t,duration=4){
  selected=change(q=>{
    const c=clip({track:trackFor(q,'text').id,name:value.split('\n')[0].slice(0,55)||'Text',kind:'text',text:value,start:quantize(start),duration});
    c.props.y=24;q.clips.push(c);return c.id;
  });
  seek(start);refresh();
}
function quantize(t){return Math.max(0,Math.round(t*p().fps)/p().fps);}
function snapTime(t,exclude){return snapOn?snap(t,p(),px(),exclude):quantize(t);}
function selectClip(cid){selected=cid;beforeId=null;refresh();}
function seek(t){preview.seek(t);}
function doSplit(){
  try{const c=clipAt();if(!c)throw new Error('Select a clip to split.');selected=change(q=>split(q,c.id,quantize(preview.t)));refresh();status('Clip split at '+timecode(preview.t));}
  catch(error){onError(error);}
}
function duplicate(atPlayhead=false){
  const c=atPlayhead?clipboard:clipAt();
  if(!c||!editable(p(),c))throw new Error('Select an unlocked clip first.');
  if(c.media&&!p().media.some(m=>m.id===c.media))throw new Error('Import the copied clip’s source media first.');
  const start=atPlayhead?quantize(preview.t):end(c);
  if(start+c.duration>3600)throw new Error('Clip exceeds the one hour timeline.');
  selected=change(q=>{
    const copy={...structuredClone(c),id:id(),start};q.clips.push(copy);return copy.id;
  });
  refresh();
}
function remove(){
  const c=clipAt();if(!editable(p(),c))throw new Error('There is no unlocked clip selected.');
  change(q=>{const i=q.clips.findIndex(x=>x.id===c.id);q.clips.splice(i,1);});
}
function download(blob,name){
  const url=URL.createObjectURL(blob), a=el('a',{href:url,download:name});
  a.click();setTimeout(()=>URL.revokeObjectURL(url),30_000);
}
const cleanName=()=>p().name.replace(/[^\p{L}\p{N} _-]+/gu,'').trim()||'orivane';
async function choose(q,at=0,cid=null){
  if(history){await save();preview.reset();}
  history=new History(q);selected=cid;beforeId=null;gradedPreview=null;aiExport=q.aiExport??null;$('viewer').classList.remove('ai-previewing');
  try{localStorage.setItem('orivane-current',q.id);}catch { /* IndexedDB is authoritative */ }
  for(const m of q.media.filter(m=>m.kind==='font')){
    try{const file=await blobFor(m);if(file)await new FontFace('orivane-'+m.id,await file.arrayBuffer()).load().then(face=>document.fonts.add(face));}
    catch(error){onError(error);}
  }
  $('project-name').value=q.name;
  preview.resize();preview.seek(at);refresh();
  $('save-status').textContent='Saved locally';
}
async function importMedia(files,relink){
  let count=0,last=null;const errors=[];
  for(const file of files){
    try{
      if(file.size>480_000_000)throw new Error('Files are limited to 480 MB each.');
      if(p().media.length>=150&&!relink)throw new Error('This project has 150 media files.');
      const kind=identify(file);
      if(relink&&kind!==relink.kind)throw new Error('Choose a '+relink.kind+' file to relink this asset.');
      const m={id:relink?.id??id(),kind,name:file.name.slice(0,220),folder:relink?.folder??folder};
      const meta=await inspect(file,m);
      await putBlob(m.id,file);
      Object.assign(m,meta);
      change(q=>{
        if(relink){q.media[q.media.findIndex(x=>x.id===m.id)]=m;for(const c of q.clips.filter(c=>c.media===m.id))if(c.offset>=m.duration&&m.duration>.03)c.offset=0;}
        else q.media.push(m);
      },{quiet:true});
      if(relink)preview.reset();
      if(kind==='audio')analyze(m,false).catch(()=>{});
      last=m;count++;
    }catch(error){errors.push(file.name+' · '+error.message+(identifyHint(file)?' Try H.264 MP4 or VP8/VP9 WebM.':''));}
  }
  renderLibrary();preview.render();
  status(errors.length?errors.join(' | '):count+' local file'+(count===1?'':'s')+(relink?' relinked':' imported'),errors.length?'Import':'Media');
  return last;
}
const identifyHint=file=>/\.(mov|mp4|webm|mkv)$/i.test(file.name);

function connectWorker(){
  if(worker)return worker;
  worker=new Worker(new URL('./export-worker.js',import.meta.url),{type:'module'});
  worker.onmessage=({data})=>{
    const item=queued.get(data.id);
    if(item){queued.delete(data.id);data.type==='error'?item.reject(new Error(data.message)):item.resolve(data);}
  };
  worker.onerror=e=>{for(const task of queued.values())task.reject(new Error(e.message||'Media worker failed'));queued.clear();worker.terminate();worker=null;};
  return worker;
}
const request=data=>new Promise((resolve,reject)=>{
  const id=++requestNumber;
  queued.set(id,{resolve,reject});connectWorker().postMessage({...data,id});
  setTimeout(()=>{if(queued.delete(id))reject(new Error('Media worker timed out.'));},35000);
});
async function analyze(m,place){
  const pid=p().id;
  let analysis=m.peaks&&m.beats?m:null;
  if(!analysis){
    const blob=await blobFor(m);
    if(!blob)throw new Error('Relink audio before analysis.');
    analysis=await request({type:'analyze',blob,duration:m.duration});
  }
  if(p().id!==pid)return;
  change(q=>{
    const media=q.media.find(x=>x.id===m.id);if(!media)return;
    media.peaks=analysis.peaks;media.beats=analysis.beats;
    if(place){
      const offset=q.clips.find(c=>c.media===m.id&&c.kind==='audio');
      q.beats=analysis.beats.map(t=>offset?offset.start+(t-offset.offset)/offset.rate:t).filter(t=>t>=0&&t<=(offset?end(offset):3600));
    }
  });
  if(place)status(analysis.beats.length+' beat onsets detected','Audio');
}
function thumbnails(media){
  const thumb=mediaThumb(media);
  return thumb?'url("'+thumb+'")':'';
}
const aiPanel=createAiPanel({
  project:p,selected:()=>selected,time:()=>preview.t,isOpen:()=>tab==='ai',thumb:mediaThumb,
  exportSettings:()=>({ratio:p().ratio,fps:p().fps,height:720,format:'webm',...aiExport}),
  event:key=>{if(Object.hasOwn(aiCounts,key))aiCounts[key]++;},
  capture:async()=>{
    const canvas=el('canvas',{width:320,height:180});canvas.getContext('2d').drawImage(preview.canvas,0,0,320,180);
    return new Promise(r=>canvas.toBlob(r,'image/jpeg',.72));
  },
  importAttachment:async(a,signal)=>{
    const dest=p().id;
    const asset={id:id(),name:a.name.slice(0,220),kind:a.kind,duration:a.duration,thumb:a.thumb?.startsWith('data:image/jpeg')?a.thumb:undefined,
      peaks:a.analysis?.audio?.peaks,beats:a.analysis?.audio?.beats,folder:'AI attachments'};
    await putBlob(asset.id,a.blob);
    signal.throwIfAborted();if(p().id!==dest)throw new DOMException('Project changed','AbortError');
    change(q=>{if(q.media.length>=150)throw new Error('Project media limit reached.');q.media.push(asset);},{quiet:true});
    return asset.id;
  },
  memory:value=>change(q=>{if(value)q.aiMemory=value;else delete q.aiMemory;}),
  undo,
  preview:draft=>{
    const t=preview.t;gradedPreview=draft;
    $('viewer').classList.toggle('ai-previewing',!!draft);
    const added=draft?.clips.filter(c=>!p().clips.some(old=>old.id===c.id))??[];
    if(added.length)preview.seek(Math.min(...added.map(c=>c.start))+.05);
    else preview.seek(t);
  },
  commit:(draft,artifacts)=>{
    gradedPreview=null;
    $('viewer').classList.remove('ai-previewing');
    if(artifacts.export)draft.aiExport=artifacts.export;
    if(artifacts.presets.length)draft.aiPresets=[...(draft.aiPresets??[]),...artifacts.presets].slice(-30);
    change(q=>Object.assign(q,draft));
    aiExport=p().aiExport??null;
    status('Approved AI edit applied','AI');
  },
});

function renderLibrary(){
  const root=$('library-body');root.classList.toggle('ai-workspace',tab==='ai');root.replaceChildren();
  $('library-title').textContent={media:'Media library',audio:'Audio',text:'Text & captions',effects:'Effects',color:'Color grading',ai:'ORIVANE AI', '3d':'3D render bridge'}[tab];
  $('editing').classList.toggle('ai-open',tab==='ai');
  if(tab==='3d'){
    const launch=el('a',{className:'studio-launch-link',href:'https://orivane-3d-studio.vividthyme65.chatgpt.site/',target:'_blank',rel:'noopener noreferrer',textContent:'Open ORIVANE 3D Studio'});
    const picker=el('input',{type:'file',accept:'image/png,image/jpeg,image/webp,video/mp4,video/webm',hidden:true});
    picker.onchange=run(async e=>{const file=e.target.files[0];e.target.value='';if(!file)return;const time=preview.t, prior=folder;folder='3D Studio renders';try{const asset=await importMedia([file]);if(asset)addMedia(asset.id,time);}finally{folder=prior;}});
    root.append(el('div',{className:'ai-header'},el('strong',{textContent:'3D → Video'}),el('small',{textContent:'Render your scene, composite it here.'})),launch,el('a',{href:'https://jessicaridelle-beep.github.io/Nexus-ai/modeling/',target:'_blank',rel:'noopener noreferrer',textContent:'Open Nexus modeling workspace'}),
      el('p',{className:'muted',textContent:'In 3D Studio choose Export → PNG viewport render or Camera render. Save the image, then import it here as an editable visual clip at the playhead.'}),
      btn('Import 3D render to timeline',()=>picker.click()),picker,
      el('small',{textContent:'PNG transparency is preserved. Rendered MP4/WebM clips work too; editable GLB scenes still belong in 3D Studio.'}));
    return;
  }
  if(tab==='media'||tab==='audio'){
    const importButton=btn('+ Import media',()=>$('import-media').click());importButton.className='primary';root.append(importButton);
    if(tab==='media'){
      const search=el('input',{type:'search',placeholder:'Search media',value:filter,ariaLabel:'Search media',oninput:e=>{
        filter=e.target.value;renderCards(list);
      }});
      const folders=[['','All media'],...new Set(p().media.map(m=>m.folder).filter(Boolean))].map(x=>typeof x==='string'?[x,x]:x);
      root.append(search,el('div',{className:'flex wrap'},select(folders,folder,v=>{folder=v;renderCards(list);},'Media folder'),
        btn('Folder',()=>{const name=prompt('Folder name for imported media',folder);if(name?.trim()){folder=name.trim().slice(0,100);status('Imports will go to '+folder);}})));
    }else root.append(el('a',{className:'studio-launch-link',href:KIO_URL,target:'_blank',rel:'noopener noreferrer',textContent:'Open KIO Voice 2.0'}),el('p',{className:'muted',textContent:'Generate neural voices and sound effects in KIO Voice. Download WAV or send an approved audio transfer to the timeline.'}),el('p',{className:'muted',textContent:'Detect beats from a sound file and use them as timeline snap points.'}));
    const list=el('div');root.append(list);renderCards(list);
    if(tab==='audio'&&clipAt()?.kind==='video')root.append(btn('Extract selected video audio',run(()=>addMedia(clipAt().media,clipAt().start,undefined,true))));
    return;
  }
  if(tab==='text'){
    root.append(btn('+ Add text',()=>addText()),btn('Import subtitles',()=>$('srt-file').click()),
      btn('Export SRT',()=>download(new Blob([formatSubtitles(p().clips)],{type:'text/plain'}),cleanName()+'.srt')));
    return;
  }
  if(tab==='effects'){
    for(const preset of p().aiPresets??[])root.append(btn(preset.name,run(()=>{
      const c=clipAt();if(!editable(p(),c)||c.kind==='audio')throw new Error('Select an unlocked visual clip.');
      patch(c.id,x=>{x.effects=structuredClone(preset.effects);});
    })));
    const group=el('div',{className:'field-grid'});
    for(const name of effects)group.append(btn(name[0].toUpperCase()+name.slice(1),run(()=>{
      const c=clipAt();if(!editable(p(),c)||c.kind==='audio')throw new Error('Select an unlocked visual clip.');
      if(c.effects.length>=8)throw new Error('This clip already has eight effects.');
      patch(c.id,x=>x.effects.push({name,amount:.85}));status(name+' added to '+c.name);
    })));
    root.append(group,el('p',{className:'muted',textContent:'Reorder and tune stacked effects in the Inspector.'}));return;
  }
  if(tab==='color'){
    const scope=el('canvas',{className:'scope',width:240,height:100,ariaLabel:'Preview RGB histogram'});
    const refreshScope=()=>{
      const temp=el('canvas',{width:160,height:90}),ctx=temp.getContext('2d',{willReadFrequently:true});ctx.drawImage(preview.canvas,0,0,160,90);
      const data=ctx.getImageData(0,0,160,90).data,channels=Array.from({length:3},()=>new Uint32Array(64));
      for(let i=0;i<data.length;i+=4)for(let c=0;c<3;c++)channels[c][data[i+c]>>2]++;
      const plot=scope.getContext('2d'),w=scope.width,h=scope.height;plot.fillStyle='#101019';plot.fillRect(0,0,w,h);plot.globalAlpha=.8;
      const top=Math.max(1,...channels.flatMap(ch=>[...ch]));
      channels.forEach((ch,c)=>{plot.strokeStyle=['#ff6b80','#64dd9c','#73a9ff'][c];plot.beginPath();ch.forEach((n,i)=>{const x=i/63*w,y=h-4-n/top*(h-8);i?plot.lineTo(x,y):plot.moveTo(x,y);});plot.stroke();});plot.globalAlpha=1;
    };
    root.append(el('strong',{textContent:'RGB histogram'}),scope,btn('Refresh scopes',refreshScope));refreshScope();
    for(const [name,props] of [['Cinematic',{contrast:1.2,saturation:.78,hue:-8}],['Neon Violet',{contrast:1.15,saturation:1.36,hue:32}],['Film Warm',{contrast:1.06,saturation:1.17,temperature:.28,gamma:1.1}],['Cold steel',{temperature:-.38,tint:.12,contrast:1.15,gain:.94}],['Monochrome',{contrast:1.18,saturation:0,hue:0}],['Reset color',Object.fromEntries(['brightness','contrast','saturation','hue','blur','temperature','tint','exposure','gamma','lift','gain'].map(k=>[k,defaults[k]]))]]){
      root.append(btn(name,run(()=>{const c=clipAt();if(!editable(p(),c)||c.kind==='audio')throw new Error('Select an unlocked visual clip.');patch(c.id,x=>Object.assign(x.props,props));})));
    }
    return;
  }
  aiPanel.render(root);
}
function renderCards(list){
  list.replaceChildren();
  const items=p().media.filter(m=>(tab==='audio'?['audio','video'].includes(m.kind):(!folder||m.folder===folder))&&m.name.toLowerCase().includes(filter.toLowerCase()));
  for(const m of items){
    const card=el('article',{className:'media-card',draggable:m.kind!=='font'});
    card.ondragstart=e=>{e.dataTransfer.setData('application/orivane-id',m.id);e.dataTransfer.effectAllowed='copy';};
    const thumb=btn(tab==='audio'?'♫':m.kind==='font'?'Aa':'',run(async()=>{
      const url=await preview.url(m);
      const dialog=el('dialog'), body=el('div',{className:'dialog-body'}), close=btn('Close',()=>dialog.close());
      dialog.append(el('header',{},el('h2',{textContent:m.name}),close),body);
      if(m.kind==='font')body.append(el('p',{textContent:'Aa Bb Cc 0123',style:'font: 32px "orivane-'+m.id+'"'}));
      else if(m.kind==='image')body.append(el('img',{src:url,alt:m.name,style:'width:100%;max-height:70dvh;object-fit:contain'}));
      else body.append(el(m.kind,{src:url,controls:true,playsInline:true,style:'max-width:100%'}));
      document.body.append(dialog);dialog.addEventListener('close',()=>dialog.remove(),{once:true});dialog.showModal();
    }),'Preview '+m.name);
    thumb.className='thumb';thumb.style.backgroundImage=thumbnails(m);
    if(!thumb.textContent&&!thumb.style.backgroundImage)thumb.textContent=m.kind==='audio'?'♫':'▧';
    const meta=el('div',{},el('b',{textContent:m.name,title:m.name}),el('small',{textContent:m.kind.toUpperCase()+(m.duration?' · '+timecode(m.duration):'')}));
    const actions=el('div',{className:'inline'});
    if(m.kind!=='font')actions.append(btn('+',run(()=>addMedia(m.id)), 'Add '+m.name+' to timeline'));
    if(!m.demo)actions.append(btn('⋯',run(async()=>{inputTarget=m;$('relink').click();}),'Relink '+m.name));
    if(tab==='audio')actions.append(btn('Beats',run(()=>analyze(m,true))));
    card.append(thumb,el('div',{className:'file-info'},meta,actions));list.append(card);
  }
  if(!items.length)list.append(el('p',{className:'muted',textContent:'No media in this view.'}));
}

function waveform(m,c){
  if(!m?.peaks?.length)return null;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  svg.setAttribute('viewBox','0 0 240 40');svg.setAttribute('preserveAspectRatio','none');svg.setAttribute('aria-hidden','true');
  const path=document.createElementNS(svg.namespaceURI,'path');
  let d='';
  for(let i=0;i<120;i++){
    const source=(c.offset+(c.reverse?-1:1)*i/120*c.duration*c.rate)/m.duration;
    const peak=m.peaks[clamp(Math.round(source*(m.peaks.length-1)),0,m.peaks.length-1)];
    const amplitude=Number.isFinite(peak)?clamp(peak,0,1)*17:0;
    d+='M'+(i*2)+' '+(20-amplitude)+'v'+(amplitude*2);
  }
  path.setAttribute('d',d);path.setAttribute('stroke','#9bf3ce');path.setAttribute('stroke-width','1.1');svg.append(path);return svg;
}
function timeline(){
  const target=$('lanes'),project=p(),scale=px();
  const total=Math.max(15,Math.ceil(length(project)+3));
  const width=Math.min(560000,Math.max(total*scale,$('timeline-scroll').clientWidth-90));
  const ruler=el('div',{className:'ruler'});
  const header=el('div',{className:'ruler-label',textContent:'TRACKS'});
  const step=Math.max(1,Math.ceil(50/scale),Math.ceil(total/500));
  const labels=el('div',{className:'ruler-body',style:'width:'+width+'px;--tick:'+scale*step+'px'});
  const trackHeight=28+project.tracks.length*50;
  for(let t=0;t*scale<width;t+=step)labels.append(el('span',{className:'tick',style:'left:'+t*scale+'px',textContent:timecode(t).slice(0,5)}));
  for(const beat of project.beats)labels.append(el('i',{className:'beat',style:'left:'+beat*scale+'px;height:'+trackHeight+'px'}));
  labels.append(el('i',{className:'playhead',style:'height:'+trackHeight+'px'}));
  const pointerSeek=e=>seek((e.clientX-labels.getBoundingClientRect().left)/scale);
  labels.onpointerdown=e=>{labels.setPointerCapture(e.pointerId);pointerSeek(e);};
  labels.onpointermove=e=>{if(labels.hasPointerCapture(e.pointerId))pointerSeek(e);};
  labels.addEventListener('keydown',e=>{if(e.key==='ArrowRight'||e.key==='ArrowLeft'){e.preventDefault();seek(preview.t+(e.key==='ArrowRight'?1:-1)/p().fps);}});
  labels.tabIndex=0;labels.setAttribute('aria-label','Timeline ruler');
  ruler.append(header,labels);
  const nodes=[ruler];
  for(const track of project.tracks){
    const row=el('div',{className:'track'});
    const trackLabel=el('div',{className:'track-header'},el('b',{textContent:track.name}));
    const toggles=el('div',{className:'flex'});
    for(const [key,icon,on] of [['locked','L','Track lock'],['hidden','V','Track hidden'],['muted','M','Track audio mute']]){
      const button=btn(icon,()=>change(q=>{const t=q.tracks.find(t=>t.id===track.id);t[key]=!t[key];}),on);
      button.setAttribute('aria-label',track.name+' '+on.toLowerCase());button.setAttribute('aria-pressed',String(!!track[key]));toggles.append(button);
    }
    trackLabel.append(toggles);row.append(trackLabel);
    const lane=el('div',{className:'track-body',style:'width:'+width+'px;--tick:'+scale*step+'px'});
    lane.dataset.track=track.id;
    lane.onclick=e=>{if(e.target===lane)seek((e.clientX-lane.getBoundingClientRect().left)/scale);};
    lane.ondragover=e=>{if(e.dataTransfer.types.includes('Files')||e.dataTransfer.types.includes('application/orivane-id')){e.preventDefault();row.classList.add('target');}};
    lane.ondragleave=()=>row.classList.remove('target');
    lane.ondrop=run(async e=>{
      e.preventDefault();row.classList.remove('target');
      const start=(e.clientX-lane.getBoundingClientRect().left)/scale;
      const incoming=e.dataTransfer.getData('application/orivane-id');
      if(incoming)addMedia(incoming,start,track.id);
      else if(e.dataTransfer.files.length){const m=await importMedia([...e.dataTransfer.files]);if(m)addMedia(m.id,start,track.id);}
    });
    for(const c of project.clips.filter(c=>c.track===track.id)){
      const m=project.media.find(m=>m.id===c.media);
      const item=el('div',{className:'clip '+c.kind+(c.id===selected?' selected':''),tabIndex:0,title:c.name+' · '+c.duration.toFixed(2)+' s',
        style:'left:'+c.start*scale+'px;width:'+c.duration*scale+'px'});
      item.setAttribute('role','button');item.setAttribute('aria-label','Select clip '+c.name);
      if(thumbnails(m))item.append(el('i',{className:'clip-image',style:'background-image:'+thumbnails(m)}));
      const wave=waveform(m,c);if(wave)item.append(wave);
      const startHandle=el('i',{className:'handle left',title:'Trim clip start'}),endHandle=el('i',{className:'handle right',title:'Trim clip end'});
      item.append(el('span',{textContent:(c.kind==='text'?'T  ':'')+c.name}),startHandle,endHandle);
      item.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();e.stopPropagation();selectClip(c.id);}};
      item.onpointerdown=e=>{
        if(e.button!==0)return;
        item.setPointerCapture(e.pointerId);
        item.classList.add('selected');
        const x=e.clientX,y=e.clientY;
        const mode=e.target===startHandle?'left':e.target===endHandle?'right':'move';
        let delta=0, moved=false;
        item.onpointermove=event=>{
          delta=(event.clientX-x)/scale;
          moved ||=Math.hypot(event.clientX-x,event.clientY-y)>5;
          if(!moved||track.locked)return;
          if(mode==='move')item.style.left=Math.min(3600-c.duration,snapTime(c.start+delta,c.id))*scale+'px';
          else {
            const from=mode==='left'?clamp(snapTime(c.start+Math.max(0,delta),c.id)-c.start,0,c.duration-1/project.fps):0;
            const to=mode==='right'?clamp(snapTime(end(c)+Math.min(0,delta),c.id)-c.start,1/project.fps,c.duration):c.duration;
            item.style.left=(c.start+from)*scale+'px';item.style.width=(to-from)*scale+'px';
          }
        };
        item.onpointercancel=()=>timeline();
        item.onpointerup=event=>{
          item.onpointermove=null;selected=c.id;beforeId=null;
          if(!moved||track.locked){refresh();return;}
          if(mode==='move'){
            const drop=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-track]')?.dataset.track;
            patch(c.id,v=>{v.start=Math.min(3600-v.duration,snapTime(c.start+delta,c.id));if(drop&&drop!==c.track){const t=project.tracks.find(t=>t.id===drop);if(t?.type===track.type&&!t.locked)v.track=t.id;}});
          }else{
            const from=mode==='left'?clamp(snapTime(c.start+Math.max(0,delta),c.id)-c.start,0,c.duration-1/project.fps):0;
            const to=mode==='right'?clamp(snapTime(end(c)+Math.min(0,delta),c.id)-c.start,1/project.fps,c.duration):c.duration;
            patch(c.id,v=>Object.assign(v,trim(v,from,to)));
          }
        };
      };
      lane.append(item);
    }
    row.append(lane);nodes.push(row);
  }
  target.replaceChildren(...nodes);transport(preview);
}
const drawInspector=createInspector($('inspector-body'),{patch,time:()=>preview.t,seek,status,before:(id,v)=>{beforeId=v?id:null;preview.render();}});
function transport(v){
  const n=performance.now();
  if(v.playing&&n-previewAt<45)return;
  previewAt=n;
  $('time').replaceChildren(timecode(v.t)+' ',el('small',{textContent:'/ '+timecode(length(gradedPreview??p()))}));
  $('play').textContent=v.playing?'Ⅱ':'▶︎';
  $('play').setAttribute('aria-label',v.playing?'Pause':'Play');
  $('preview-meta').textContent=v.playing&&v.fps?Math.round(v.fps)+' FPS':v.compositor.renderer;
  $('preview-empty').hidden=!!p().clips.length;
  const bar=$('lanes').querySelector('.playhead');
  if(bar)bar.style.left=v.t*px()+'px';
}
function refresh(quiet=false){
  if(preview.t>length(p()))preview.seek(length(p()));
  if(!quiet){timeline();drawInspector(p(),clipAt());renderLibrary();}
  else timeline();
  $('inspector-type').textContent=clipAt()?.kind.toUpperCase()??'CLIP';
  $('undo').disabled=!history.previous.length;$('redo').disabled=!history.next.length;
  for(const x of ['split','duplicate','delete'])$(x).disabled=!editable(p(),clipAt());
  $('ratio').value=p().ratio;
  const r=p().ratio.split(':');$('stage').style.setProperty('--aspect',r.join('/'));layoutPreview();
  preview.render();
}
function layoutPreview(){
  const box=$('stage'), [x,y]=p().ratio.split(':').map(Number);
  const style=getComputedStyle(box),padding=parseFloat(style.paddingLeft)*2;
  const w=Math.min(box.clientWidth-padding,(box.clientHeight-padding)*x/y);
  box.style.setProperty('--viewer-width',Math.max(1,Math.floor(w))+'px');
}
function diagnose(){
  const e=exportState?.opts;
  $('diagnostics').textContent=[
    'Preview compositor · '+preview.compositor.renderer+' ('+(preview.low?'adaptive fast':preview.quality)+')',
    'WebGPU adapter API · '+(navigator.gpu?'available':'unavailable'), 'WebCodecs · '+(globalThis.VideoEncoder&&globalThis.VideoDecoder?'available':'unavailable'),
    'Preview decoder · browser media element', 'Export decoder · WebCodecs through Mediabunny',
    'Export encoder · '+(e?e.codec+' / '+e.format:'idle'), 'Preview cadence · '+preview.fps.toFixed(1)+' FPS',
    'Last compositor frame · '+preview.frameTime.toFixed(1)+' ms',
    'JS heap · '+(performance.memory?(performance.memory.usedJSHeapSize/1048576).toFixed(1)+' MiB':'unavailable'),
    'Save status · '+(lastSaved||'no write this session'),'',...visibleLog,
  ].join('\n');
}
async function storageStats(){try{const e=await navigator.storage.estimate();if(e.usage!==undefined)$('storage').textContent=Math.round(e.usage/1048576)+' MiB local storage';}catch{ /* optional stats */ }}
async function dashboard(){
  projectCache=(await projects()).sort((a,b)=>b.updated-a.updated);
  $('project-list').replaceChildren(...projectCache.map(q=>{
    const button=btn('',run(async()=>{if(q.id!==p().id)await choose(validateProject(q));$('projects-dialog').close();}));
    button.className='project-row';
    const thumb=mediaThumb(q.media.find(m=>m.kind==='video'||m.kind==='image'));
    if(thumb)button.append(el('img',{src:thumb,alt:'',style:'width:50px;height:31px;object-fit:cover;border-radius:4px'}));
    button.append(el('strong',{textContent:q.name,style:'flex:1;align-self:center'}),el('small',{textContent:q.clips.length+' clips',style:'align-self:center'}));
    return button;
  }));
  $('projects-dialog').showModal();storageStats();
}

const resolution=()=>{
  const opts={height:+$('resolution').value,fps:+$('export-fps').value,bitrate:Math.round($('bitrate').valueAsNumber*1e6),audio:+$('audio-bitrate').value,format:$('container').value,codec:$('codec').value};
  const [a,b]=$('export-ratio').value.split(':').map(Number);
  opts.width=Math.round(opts.height*a/b/2)*2;
  if(a<b){opts.width=opts.height;opts.height=Math.round(opts.width*b/a/2)*2;}
  return opts;
};
const recordTypes={webm:['video/webm;codecs=vp8,opus','video/webm;codecs=vp9,opus','video/webm'],mp4:['video/mp4']};
let probeToken=0;
async function probe(){
  const token=++probeToken, opts=resolution(), old=$('codec').value;
  $('start-export').disabled=true;
  $('export-estimate').textContent=opts.width+' × '+opts.height+' · '+opts.fps+' fps · about '+((opts.bitrate+opts.audio)*length(p())/8e6).toFixed(1)+' MB';
  $('export-status').textContent='Checking encoder support…';
  let possibilities=[];
  if(globalThis.VideoEncoder&&globalThis.OffscreenCanvas){
    const result=await request({type:'probe',settings:opts}).catch(()=>null);
    const hasAudio=p().clips.some(c=>['audio','video'].includes(c.kind)&&!c.muted&&!c.freeze&&!available(p(),c)?.muted&&!available(p(),c)?.hidden);
    if(result&&(!hasAudio||result.audio[opts.format]))possibilities=result.video[opts.format].map(x=>[x,({vp8:'VP8',vp9:'VP9',av1:'AV1',avc:'H.264',hevc:'HEVC'})[x]+(result.hardware?.[opts.format]?.includes(x)?' · HW preferred':'')]);
  }
  if(opts.fps<=60&&opts.height<=1920&&HTMLCanvasElement.prototype.captureStream&&globalThis.MediaRecorder&&recordTypes[opts.format].some(type=>MediaRecorder.isTypeSupported(type)))possibilities.push(['record','Browser recorder']);
  if(token!==probeToken)return;
  $('codec').replaceChildren(...possibilities.map(([v,label])=>new Option(label,v,false,v===old)));
  $('start-export').disabled=!possibilities.length||!length(p())||!!exportState;
  $('export-status').textContent=possibilities.length?'':'No compatible video and audio encoder at these settings.';
}

async function startExport(){
  if(exportState)return;
  const opts=resolution(), snapshot=structuredClone(p());
  const duration=length(snapshot);
  if(!opts.codec||duration<.02||duration>300)throw new Error('Choose a supported encoder and a timeline no longer than five minutes.');
  if(!Number.isFinite(opts.bitrate)||opts.bitrate<250000||opts.bitrate>60000000)throw new Error('Specify a bitrate between 0.25 and 60 Mbps.');
  if((opts.bitrate+opts.audio)*duration/8>200_000_000)throw new Error('This export exceeds an estimated 200 MB. Reduce duration or bitrate.');
  preview.pause();
  $('progress').value=0;$('progress').hidden=false;
  $('start-export').disabled=true;$('cancel-export').disabled=false;
  $('export-status').textContent='Preparing timeline…';
  const state={opts,aborted:false};exportState=state;
  try{
    if(opts.codec==='record')await realtime(snapshot,opts,state);
    else{
      const used=new Set(snapshot.clips.filter(c=>!available(snapshot,c)?.hidden).map(c=>c.media));
      const files=[];
      for(const m of snapshot.media.filter(m=>used.has(m.id)||m.kind==='font')){
        if(state.aborted)return;
        const blob=await blobFor(m);if(!blob&&used.has(m.id))throw new Error('Relink '+m.name+' first.');if(blob)files.push([m.id,blob]);
      }
      if(state.aborted)return;
      exportWorker=new Worker(new URL('./export-worker.js',import.meta.url),{type:'module'});
      await new Promise((resolve,reject)=>{
        state.release=resolve;
        exportWorker.onerror=e=>reject(new Error(e.message||'Export worker failed.'));
        exportWorker.onmessage=({data})=>{
          if(data.type==='status')$('export-status').textContent=data.text;
          if(data.type==='progress')drawProgress(data.done/data.total);
          if(data.type==='error')reject(new Error(data.message));
          if(data.type==='done'){
            const blob=new Blob([data.buffer],{type:data.mime});
            finishVideo(blob,opts);resolve();
          }
        };
        exportWorker.postMessage({type:'export',project:snapshot,files,settings:opts});
      });
    }
  }catch(error){if(!state.aborted){$('export-status').textContent=error.message;onError(error);}}
  finally{
    exportWorker?.terminate();exportWorker=null;
    exportState=null;$('cancel-export').disabled=true;$('start-export').disabled=false;
    if(state.aborted)$('export-status').textContent='Export canceled.';
  }
}
function drawProgress(v){$('progress').value=Math.min(1,v);$('export-status').textContent='Rendering '+Math.floor(v*100)+'%';}
function finishVideo(blob,opts){
  if(!blob.size)throw new Error('The encoder returned an empty file.');
  $('progress').value=1;
  $('export-status').textContent='Video ready · '+(blob.size/1048576).toFixed(2)+' MiB. Download started.';
  status('Exported '+opts.format.toUpperCase()+' · '+opts.width+' × '+opts.height,'Export');
  download(blob,cleanName()+'.'+opts.format);
}

async function realtime(snapshot,opts,state){
  if(snapshot.clips.some(c=>c.reverse&&['audio','video'].includes(c.kind)&&!c.muted&&!available(snapshot,c)?.muted))
    throw new Error('Use a WebCodecs encoder to export reversed audio.');
  const mimeType=recordTypes[opts.format].find(x=>MediaRecorder.isTypeSupported(x));
  const canvas=document.createElement('canvas'),out=canvas.getContext('2d');
  canvas.width=opts.width;canvas.height=opts.height;
  const audio=await preview.audio.context();
  const dst=audio.createMediaStreamDestination();
  preview.audio.output=dst;
  for(const nodes of preview.audio.nodes.values()){nodes.dry.disconnect();nodes.wet.disconnect();nodes.dry.connect(dst);nodes.wet.connect(dst);}
  const media=canvas.captureStream(opts.fps);
  dst.stream.getAudioTracks().forEach(t=>media.addTrack(t));
  const recorded=[], recorder=new MediaRecorder(media,{mimeType,videoBitsPerSecond:opts.bitrate,audioBitsPerSecond:opts.audio});
  const stop=new Promise((resolve,reject)=>{
    recorder.ondataavailable=e=>{if(e.data.size)recorded.push(e.data);};
    recorder.onstop=resolve;recorder.onerror=e=>reject(e.error??new Error('Browser recorder failed.'));
  });
  const old=preview.t, original=preview.project;
  preview.reset();preview.project=()=>snapshot;
  preview.seek(0);
  try{
    await Promise.all([...preview.pending.values()]);
    if(preview.failed.size)throw new Error('A timeline clip could not be decoded.');
    if(state.aborted)return;
    preview.render();
    out.drawImage(preview.canvas,0,0,canvas.width,canvas.height);
    recorder.start(250);await preview.play();
    await new Promise(resolve=>{
      state.release=resolve;
      function frame(){
        if(state.aborted)return resolve();
        out.drawImage(preview.canvas,0,0,canvas.width,canvas.height);drawProgress(preview.t/length(snapshot));
        if(preview.playing)requestAnimationFrame(frame);else resolve();
      }
      requestAnimationFrame(frame);
    });
    if(recorder.state!=='inactive')recorder.stop();
    await stop;
    if(!state.aborted)finishVideo(new Blob(recorded,{type:recorder.mimeType}),opts);
  }finally{
    preview.reset();preview.audio.output=null;preview.project=original;preview.seek(old);
    for(const track of media.getTracks())track.stop();
  }
}
function bind(){
  $('project-name').onchange=e=>{const name=e.target.value.trim()||'Untitled project';change(q=>q.name=name,{quiet:true});e.target.value=name;};
  $('undo').onclick=()=>undo();$('redo').onclick=()=>undo(true);
  $('split').onclick=doSplit;$('duplicate').onclick=run(()=>duplicate());$('delete').onclick=run(remove);
  $('snap').onclick=()=>{snapOn=!snapOn;$('snap').setAttribute('aria-pressed',String(snapOn));};
  $('zoom').oninput=timeline;
  $('ratio').onchange=e=>{change(q=>q.ratio=e.target.value);preview.resize();};
  $('preview-quality').onchange=e=>{preview.quality=e.target.value;preview.resize();};
  $('toggle-inspector').onclick=()=>{$('editing').classList.toggle('no-inspector');layoutPreview();};
  $('hide-library').onclick=()=>{$('editing').classList.add('no-library');layoutPreview();};
  for(const item of document.querySelectorAll('[data-tab]'))item.onclick=()=>{
    if(tab==='ai'&&item.dataset.tab!=='ai')aiPanel.resetPreview();
    if(tab===item.dataset.tab&&!$('editing').classList.contains('no-library')&&innerWidth<=650){$('editing').classList.add('no-library');return;}
    tab=item.dataset.tab;
    for(const b of document.querySelectorAll('[data-tab]'))b.classList.toggle('active',b===item);
    $('editing').classList.remove('no-library');
    if(innerWidth<=650)$('editing').classList.add('no-inspector');
    renderLibrary();layoutPreview();
  };
  if(innerWidth<=650)$('editing').classList.add('no-library','no-inspector');
  $('fullscreen').onclick=run(async()=>{
    if(document.fullscreenElement)await document.exitFullscreen();
    else{
      if(!$('viewer').requestFullscreen)throw new Error('Fullscreen is unavailable in this browser.');
      await $('viewer').requestFullscreen();
      try{await screen.orientation?.lock?.('landscape');}catch { /* browser controls orientation */ }
    }
  });
  document.addEventListener('fullscreenchange',layoutPreview);
  $('play').onclick=run(()=>preview.playing?preview.pause():preview.play());
  $('first').onclick=()=>seek(0);$('last').onclick=()=>seek(length(p()));
  $('prev').onclick=()=>seek(quantize(preview.t-1/p().fps));$('next').onclick=()=>seek(quantize(preview.t+1/p().fps));
  $('add-track').onclick=run(()=>{
    const kind=prompt('Track type: video or audio','video');if(kind===null)return;
    const type=kind.trim().toLowerCase();if(!['video','audio'].includes(type))throw new Error('Use “video” or “audio”.');
    change(q=>{
      if(q.tracks.length>=12)throw new Error('This project has twelve tracks.');
      const track={id:id(),name:(type==='audio'?'Audio ':'Layer ')+(q.tracks.length+1),type:type==='audio'?'audio':'visual'};
      type==='audio'?q.tracks.push(track):q.tracks.unshift(track);
    });
  });
  $('import-media').onchange=run(async e=>{const files=[...e.target.files];e.target.value='';if(files.length)await importMedia(files);});
  $('relink').onchange=run(async e=>{const files=[...e.target.files],m=inputTarget;e.target.value='';inputTarget=null;if(files.length&&m)await importMedia(files,m);});
  $('srt-file').onchange=run(async e=>{
    const f=e.target.files[0];e.target.value='';if(!f)return;
    if(f.size>400000)throw new Error('Subtitle file exceeds 400 KB.');
    const cues=parseSubtitles(await f.text());
    if(!cues.length)throw new Error('No valid SRT or WebVTT cues.');
    if(cues.length+p().clips.length>300)throw new Error('The subtitle file would exceed the 300-clip project limit.');
    change(q=>{
      const track=trackFor(q,'text');
      for(const cue of cues){const c=clip({track:track.id,kind:'text',name:cue.text.slice(0,55),...cue,color:'#ffffff',outline:true,textSize:6});c.props.y=32;q.clips.push(c);}
    });
    status(cues.length+' editable captions imported');
  });
  $('dashboard').onclick=run(dashboard);
  $('new-project').onclick=run(async()=>{const q=project();await putProject(q);await choose(q);$('projects-dialog').close();});
  $('clone-project').onclick=run(async()=>{const q=structuredClone(p());q.id=id();q.name=(q.name+' copy').slice(0,100);q.updated=Date.now();await putProject(q);await choose(q);$('projects-dialog').close();});
  $('open-project-file').onclick=()=>$('project-file').click();
  $('save-project-file').onclick=run(async()=>{const q=p();const blob=await packageProject(q);download(blob,cleanName()+'.orivane');status('Project and available source files downloaded');});
  $('project-file').onchange=run(async e=>{
    const file=e.target.files[0];e.target.value='';if(!file)return;
    const pack=await openPackage(file), q=pack.project;
    // A package import creates a new copy with independent asset references.
    const remap=new Map(q.media.filter(m=>!m.demo).map(m=>[m.id,id()]));
    for(const [mid,blob] of pack.blobs)await putBlob(remap.get(mid),blob);
    if(!pack.blobs.length)for(const [mid,newId] of remap){const existing=await getBlob(mid);if(existing)await putBlob(newId,existing);}
    for(const m of q.media)if(remap.has(m.id))m.id=remap.get(m.id);
    for(const c of q.clips){
      if(remap.has(c.media))c.media=remap.get(c.media);
      if(c.font.startsWith('orivane-')&&remap.has(c.font.slice(8)))c.font='orivane-'+remap.get(c.font.slice(8));
    }
    q.id=id();q.updated=Date.now();await putProject(q);await choose(q);$('projects-dialog').close();
    status('Project imported');
  });
  $('open-export').onclick=run(async()=>{
    $('export-ratio').value=aiExport?.ratio??p().ratio;$('export-fps').value=aiExport?.fps??p().fps;
    if(aiExport){$('resolution').value=aiExport.height;$('container').value=aiExport.format;$('bitrate').value=aiExport.mbps;}
    $('export-dialog').showModal();await probe();
  });
  for(const id of ['resolution','export-fps','export-ratio','container','bitrate','audio-bitrate'])$(id).onchange=run(probe);
  $('export-form').onsubmit=run(e=>{e.preventDefault();return startExport();});
  $('cancel-export').onclick=()=>{if(exportState){exportState.aborted=true;exportWorker?.terminate();exportState.release?.();}};
  $('export-dialog').addEventListener('cancel',e=>{if(exportState)e.preventDefault();});
  $('debug').onclick=()=>{diagnose();$('debug-dialog').showModal();};
  $('studio-report').onclick=run(async()=>{
    const available=new Set();
    for(const media of p().media)if(media.demo||await getBlob(media.id))available.add(media.id);
    const issues=verifyTimeline(p(),available).map(({code,severity})=>({code,severity}));
    download(new Blob([JSON.stringify({name:'Studio diagnostic report',schema:1,checks:issues,activity:aiCounts,
      renderer:preview.compositor.renderer,webCodecs:typeof VideoDecoder!=='undefined',previewFps:Math.round(preview.fps),saved:!!lastSaved},null,2)],{type:'application/json'}),'orivane-studio-report.json');
  });
  for(const button of document.querySelectorAll('[data-close]'))button.onclick=()=>{
    if(button.closest('dialog').id==='export-dialog'&&exportState){status('Cancel or finish the export before closing its controls.');return;}
    button.closest('dialog').close();
  };
  const drag=$('splitter');
  const setHeight=h=>document.documentElement.style.setProperty('--timeline',clamp(h,128,innerHeight*.62)+'px');
  drag.onpointerdown=e=>{drag.setPointerCapture(e.pointerId);const from=e.clientY,h=$('timeline').clientHeight;drag.onpointermove=v=>{if(drag.hasPointerCapture(v.pointerId))setHeight(h+from-v.clientY);};};
  drag.onkeydown=e=>{if(e.key==='ArrowUp'||e.key==='ArrowDown'){e.preventDefault();setHeight($('timeline').clientHeight+(e.key==='ArrowUp'?15:-15));}};
  addEventListener('keydown',e=>{
    if(e.target.closest?.('input,select,textarea,button,summary')||document.querySelector('dialog[open]'))return;
    if(e.code==='Space'){e.preventDefault();$('play').click();}
    if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();seek(quantize(preview.t+(e.key==='ArrowLeft'?-1:1)/p().fps));}
    if(e.key==='Delete'||e.key==='Backspace'){e.preventDefault();if(editable(p(),clipAt()))remove();}
    const k=e.key.toLowerCase(), mod=e.ctrlKey||e.metaKey;
    if(!mod&&k==='s')doSplit();
    if(mod&&k==='z'){e.preventDefault();undo(e.shiftKey);}
    if(mod&&k==='y'){e.preventDefault();undo(true);}
    if(mod&&k==='c'&&clipAt())clipboard=structuredClone(clipAt());
    if(mod&&k==='v'&&clipboard){e.preventDefault();try{duplicate(true);}catch(error){onError(error);}}
  });
  document.addEventListener('visibilitychange',()=>{if(document.hidden&&saveTimer)save();});
  new ResizeObserver(layoutPreview).observe($('stage'));
}
async function start(){
  const qs=await projects();
  let active;
  try{const id=localStorage.getItem('orivane-current');active=qs.find(q=>q.id===id);}catch { /* open newest */ }
  active??=qs.sort((a,b)=>b.updated-a.updated)[0];
  const fresh=!active;
  if(fresh){active=demo();await putProject(active);}
  preview=new Preview($('preview'),()=>gradedPreview??(beforeId?{...p(),clips:p().clips.map(c=>c.id===beforeId?{...c,effects:[],keys:Object.fromEntries(Object.entries(c.keys).filter(([k])=>!['brightness','contrast','saturation','hue','blur','temperature','tint','exposure','gamma','lift','gain'].includes(k))),props:{...c.props,...Object.fromEntries(['brightness','contrast','saturation','hue','blur','temperature','tint','exposure','gamma','lift','gain'].map(k=>[k,defaults[k]]))}}:c)}:p()),transport,onError);
  await choose(validateProject(active),fresh?4.2:0,fresh?'demo-shot':null);
  bind();
  status('ORIVANE 2.0 ready · media stays local unless approved');
  bindKioImport(async file=>{const prior=folder,time=preview.t,projectId=p().id;folder='KIO Voice';try{const asset=await importMedia([file]);if(!asset||p().id!==projectId)throw Error('KIO audio could not be imported into the current project.');addMedia(asset.id,time);status('KIO Voice audio added at the playhead');}finally{folder=prior;}},status);
  storageStats();
  if(navigator.serviceWorker){
    const update=location.hostname.endsWith('.chatgpt.site')
      ? navigator.serviceWorker.getRegistration().then(registration=>registration?.unregister())
      : navigator.serviceWorker.register('./sw.js');
    update.catch(()=>{ /* Editing and online export are independent of offline caching. */ });
  }
}
start().catch(onError);
