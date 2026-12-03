import { active, clamp, length, sourceTime } from './model.js';
import { blobFor, demoURLs } from './storage.js';
import { Compositor } from './compositor.js';
import { PreviewAudio } from './audio.js';

function once(el,event,ms=12000){
  return new Promise((resolve,reject)=>{
    const done=(error)=>{clearTimeout(timer);el.removeEventListener(event,on);el.removeEventListener('error',fail);error?reject(error):resolve();};
    const on=()=>done(), fail=()=>done(new Error('The browser could not decode this file.'));
    const timer=setTimeout(()=>done(new Error('Media did not load in time.')),ms);
    el.addEventListener(event,on,{once:true});el.addEventListener('error',fail,{once:true});
  });
}
export function identify(f){
  const n=f.name.toLowerCase(), t=f.type;
  if(t.startsWith('font/')||/\.(ttf|otf|woff2?)$/.test(n))return 'font';
  if(t.startsWith('image/')&&t!=='image/svg+xml'||/\.(png|jpe?g|gif|webp)$/.test(n))return 'image';
  if(t.startsWith('audio/')||/\.(mp3|wav|m4a|ogg|flac)$/.test(n))return 'audio';
  if(t.startsWith('video/')||/\.(mp4|mov|webm|mkv|m4v)$/.test(n))return 'video';
  throw new Error('Unsupported file type.');
}
export async function inspect(file,media){
  if(media.kind==='font'){
    const face=await new FontFace('orivane-'+media.id,await file.arrayBuffer()).load();
    document.fonts.add(face);return {duration:0};
  }
  const url=URL.createObjectURL(file);
  try{
    if(media.kind==='image'){
      const image=new Image();const load=once(image,'load');image.src=url;await load;
      if(image.naturalWidth*image.naturalHeight>40_000_000)throw new Error('Image exceeds 40 megapixels.');
      const thumb=document.createElement('canvas');thumb.width=155;thumb.height=88;
      const scale=Math.max(thumb.width/image.naturalWidth,thumb.height/image.naturalHeight);
      const w=image.naturalWidth*scale,h=image.naturalHeight*scale;
      thumb.getContext('2d').drawImage(image,(thumb.width-w)/2,(thumb.height-h)/2,w,h);
      return {duration:3,width:image.naturalWidth,height:image.naturalHeight,thumb:thumb.toDataURL('image/jpeg',.65),animated:/gif$/i.test(file.type||file.name)};
    }
    const el=document.createElement(media.kind);
    el.preload='auto';el.muted=true;el.playsInline=true;
    const load=once(el,'loadedmetadata');el.src=url;await load;
    const d=el.duration;
    if(!Number.isFinite(d)||d<.02||d>3600)throw new Error('Media duration must be between one frame and one hour.');
    const result={duration:d,width:el.videoWidth,height:el.videoHeight};
    if(media.kind==='video'){
      const thumb=document.createElement('canvas');thumb.width=155;thumb.height=88;
      try{
        el.currentTime=Math.min(.35,d/2);
        if(el.readyState<2||el.seeking)await once(el,'seeked',4000);
        const scale=Math.max(thumb.width/el.videoWidth,thumb.height/el.videoHeight);
        const w=el.videoWidth*scale,h=el.videoHeight*scale;
        thumb.getContext('2d').drawImage(el,(thumb.width-w)/2,(thumb.height-h)/2,w,h);
        result.thumb=thumb.toDataURL('image/jpeg',.62);
      }catch{ /* metadata is enough to place the clip */ }
    }
    el.removeAttribute('src');el.load();
    return result;
  }finally{URL.revokeObjectURL(url);}
}

export class Preview {
  entries=new Map(); urls=new Map(); pending=new Map(); failed=new Set(); audio=new PreviewAudio();
  last=0; frameTime=0; fps=0; samples=0; low=false; playing=false; t=0; started=0; base=0; quality='auto'; generation=0;
  constructor(canvas,project,tick,error){
    this.canvas=canvas;this.project=project;this.tick=tick;this.error=error;
    this.compositor=new Compositor(canvas);
    const loop=time=>{
      if(this.last&&this.playing&&time-this.last<150){
        const fps=1000/(time-this.last);
        this.fps=this.fps ? this.fps*.94+fps*.06 : fps;
        this.samples++;
        if(this.quality==='auto'&&this.samples%95===0){
          if(this.fps<41&&!this.low){this.low=true;this.resize();}
          else if(this.fps>56&&this.low){this.low=false;this.resize();}
        }
      }
      this.last=time;
      if(this.playing){
        this.t=this.base+(time-this.started)/1000;
        if(this.t>=length(this.project())){this.t=length(this.project());this.pause();}
        this.render();
      }
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
  resize(){
    const [x,y]=this.project().ratio.split(':').map(Number);
    const side=this.quality==='low'||this.quality==='auto'&&this.low?560:1100;
    this.canvas.width=Math.round(x/Math.max(x,y)*side);this.canvas.height=Math.round(y/Math.max(x,y)*side);
    this.render();
  }
  async url(media){
    if(media.demo)return demoURLs[media.demo];
    if(!this.urls.has(media.id)){
      const blob=await blobFor(media);if(!blob)throw new Error('Relink '+media.name+' to restore this clip.');
      if(!this.urls.has(media.id))this.urls.set(media.id,URL.createObjectURL(blob));
    }
    return this.urls.get(media.id);
  }
  load(c, m){
    const key=c.id;
    if(this.pending.has(key)||this.entries.has(key)||this.failed.has(key))return;
    const generation=this.generation;
    const work=(async()=>{
      const src=await this.url(m);
      if(generation!==this.generation)return;
      const el=m.kind==='image'?new Image():document.createElement(c.kind==='audio'&&m.kind==='audio'?'audio':'video');
      const moving=m.kind!=='image';
      if(moving){el.preload='auto';el.playsInline=true;el.muted=true;el.preservesPitch=true;el.addEventListener('seeked',()=>{if(!this.playing)this.render();});}
      const ready=once(el,moving?'loadeddata':'load');
      el.src=src;
      await ready;
      if(generation!==this.generation){if(moving){el.removeAttribute('src');el.load();}return;}
      this.entries.set(key,{el,moving,media:m.id});
      if(moving)this.audio.attach(c,el);
      if(!this.playing)this.render();
    })().catch(error=>{if(generation===this.generation){this.failed.add(key);this.error(error);}}).finally(()=>{if(generation===this.generation)this.pending.delete(key);});
    this.pending.set(key,work);
  }
  remove(c){const entry=this.entries.get(c);if(!entry)return;if(entry.moving){entry.el.pause();entry.el.removeAttribute('src');entry.el.load();}this.entries.delete(c);this.audio.remove(c);}
  reset(){
    this.pause();this.generation++;
    for(const key of this.entries.keys())this.remove(key);
    for(const url of this.urls.values())URL.revokeObjectURL(url);
    this.urls.clear();this.pending.clear();this.failed.clear();
  }
  async play(){
    if(!length(this.project()))return;
    await this.audio.context();
    for(const [key,item] of this.entries){if(item.moving&&!this.audio.nodes.has(key))this.audio.attach({id:key},item.el);}
    if(this.t>=length(this.project())-.001)this.t=0;
    this.base=this.t;this.started=performance.now();this.playing=true;this.render();
  }
  pause(){this.playing=false;for(const e of this.entries.values())if(e.moving)e.el.pause();this.tick(this);}
  seek(t){this.t=clamp(t,0,length(this.project()));if(this.playing){this.base=this.t;this.started=performance.now();}this.render(true);}
  render(seeking=false){
    const start=performance.now(),p=this.project(),duration=length(p);
    const t=clamp(this.t,0,Math.max(0,duration-.001));
    const items=active(p,t), desired=new Set(items.map(c=>c.id)), drawn=new Map();
    for(const [key,e] of this.entries)if(!desired.has(key)&&e.moving&&!e.el.paused)e.el.pause();
    for(const [key] of this.entries)if(!p.clips.some(c=>c.id===key)||this.entries.size>14&&!desired.has(key))this.remove(key);
    for(const c of items){
      if(c.kind==='text')continue;
      const m=p.media.find(m=>m.id===c.media);
      let entry=this.entries.get(c.id);
      if(entry&&entry.media!==m?.id){this.remove(c.id);entry=null;}
      if(!entry){if(m)this.load(c,m);continue;}
      if(c.kind!=='audio')drawn.set(c.id,entry.el);
      if(!entry.moving)continue;
      const {el}=entry;
      const source=clamp(sourceTime(c,t),0,Math.max(0,(el.duration||m.duration)-.015));
      this.audio.tick(p,c,el,t);
      const following=this.playing&&!c.reverse&&!c.freeze&&source<(el.duration||m.duration)-.021;
      const gap=Math.abs(el.currentTime-source);
      if(!el.seeking&&(seeking||gap>(following ? .13 : .018)))el.currentTime=source;
      if(following){
        const rate=clamp((sourceTime(c,t+.008)-sourceTime(c,t))/.008,.1,8);
        if(Math.abs(el.playbackRate-rate)>.025)el.playbackRate=rate;
        if(el.paused&&!el.seeking)el.play().catch(()=>{});
      }else if(!el.paused)el.pause();
    }
    this.compositor.paint(p,t,drawn,this.quality==='low'||this.quality==='auto'&&this.low?'low':'full');
    this.frameTime=performance.now()-start;
    this.tick(this);
  }
}
