export const id = () => globalThis.crypto.randomUUID();
export const clamp = (n, min, max) => Math.min(max, Math.max(min, n));
export const end = c => c.start + c.duration;
export const length = p => Math.max(0, ...p.clips.map(end));
export const fields = {
  x: [0,-100,100], y: [0,-100,100], scale: [1,.05,6], rotation: [0,-1080,1080],
  opacity: [1,0,1], anchorX: [.5,0,1], anchorY: [.5,0,1], blur: [0,0,38],
  brightness: [1,0,3], contrast: [1,0,3], saturation: [1,0,3], hue: [0,-360,360],
  temperature: [0,-1,1], tint: [0,-1,1], exposure: [0,-3,3], gamma: [1,.4,2.5], lift: [0,-.3,.3], gain: [1,.25,2],
  volume: [1,0,2], intensity: [1,0,2], maskX: [.5,0,1], maskY: [.5,0,1],
};
export const effects = ['glow','vignette','grain','rgb','pixel','mirror','shake','matrix','flash','scanlines','wave'];
export const transitions = ['none','fade','slide','zoom','spin','flash','blur','wipe','whip'];
export const blends = ['source-over','screen','multiply','overlay','lighter','difference'];
export const eases = ['linear','in','out','in-out','bezier','elastic','bounce'];
export const gradeFields=['temperature','tint','exposure','gamma','lift','gain'];
export const defaults = Object.fromEntries(Object.entries(fields).map(([k, [v]]) => [k,v]));
export function timecode(t) {
  const cents=Math.max(0,Math.round(t*100));
  return String(Math.floor(cents/6000)).padStart(2,'0')+':'+(cents%6000/100).toFixed(2).padStart(5,'0');
}

export function project(name = 'Untitled project') {
  return {version:1,id:id(),name,ratio:'16:9',fps:30,updated:Date.now(),media:[],tracks:[
    { id:'titles', name:'Titles', type:'visual' }, { id:'video', name:'Video', type:'visual' },
    { id:'audio', name:'Audio', type:'audio' },
  ],clips:[],beats:[]};
}

export function clip(data) {
  return { id:id(), start:0, offset:0, duration:3, rate:1, reverse:false, freeze:false, motion:false,
    text:'', font:'system-ui', textSize:9, color:'#ffffff', outline:false, shadow:true, typewriter:false,
    props:{...defaults}, keys:{}, effects:[], mask:'none', maskSize:.78, invert:false, blend:'source-over',
    transition:'none', transitionOut:'none', transitionTime:.45, fadeIn:0, fadeOut:0, muted:false, bass:0, echo:0, normalize:false, envelope:null,
    ...data };
}

export function easing(t, mode, handles) {
  if (mode === 'in') return t*t;
  if (mode === 'out') return 1-(1-t)**2;
  if (mode === 'in-out') return t<.5 ? 2*t*t : 1-(-2*t+2)**2/2;
  if (mode === 'elastic') return t===0 || t===1 ? t : 2**(-10*t)*Math.sin((t*10-.75)*2*Math.PI/3)+1;
  if (mode === 'bounce') {
    for (const [edge, shift, base] of [[1/2.75,0,0],[2/2.75,1.5/2.75,.75],[2.5/2.75,2.25/2.75,.9375],[2,2.625/2.75,.984375]]) {
      if (t < edge) return 7.5625*(t-shift)**2+base;
    }
  }
  if (mode === 'bezier') {
    const [x1,y1,x2,y2] = handles ?? [.25,.1,.25,1];
    const axis = (p,a,b) => 3*(1-p)**2*p*a+3*(1-p)*p*p*b+p**3;
    let lo=0, hi=1;
    for (let i=0;i<20;i++) { const m=(lo+hi)/2; if(axis(m,x1,x2)<t) lo=m; else hi=m; }
    return axis((lo+hi)/2,y1,y2);
  }
  return t;
}

function readKeys(keys, fallback, t) {
  if (!keys?.length) return fallback;
  if (t <= keys[0].t) return keys[0].v;
  const i = keys.findIndex(k => k.t > t);
  if (i === -1) return keys.at(-1).v;
  const a = keys[i-1], b = keys[i];
  return a.v+(b.v-a.v)*easing((t-a.t)/(b.t-a.t),b.ease,b.handles);
}
export function value(c, key, local) { return readKeys(c.keys[key], c.props[key]??defaults[key], local); }
export function putKey(c, key, t, v, ease = 'linear', handles) {
  if (!fields[key] || !Number.isFinite(t) || !Number.isFinite(v) || !eases.includes(ease)) throw new Error('Invalid keyframe.');
  const frames = c.keys[key] ?? [];
  const time = Math.round(clamp(t,0,c.duration)*1000)/1000;
  c.keys[key] = [...frames.filter(p => Math.abs(p.t-time) > .0001), {t:time,v:clamp(v,fields[key][1],fields[key][2]),ease, ...(handles?{handles}:{})}].sort((a,b)=>a.t-b.t);
}

export function sourceTime(c, t) {
  const local = clamp(t-c.start,0,c.duration);
  const internal = (c.envelope?.origin ?? 0)+local;
  if(c.freeze) return c.offset;
  const keys = c.envelope?.keys;
  let amount = internal*c.rate;
  if (keys?.length && internal>0) {
    const boundaries = [0,...keys.map(k=>k.t).filter(t=>t>0&&t<internal),internal];
    amount = 0;
    for(let i=1;i<boundaries.length;i++){
      const a=boundaries[i-1],b=boundaries[i], step=(b-a)/12;
      for(let j=0;j<12;j++) amount += step*readKeys(keys,c.rate,a+(j+.5)*step);
    }
    const origin=c.envelope.origin;
    if(origin) return c.offset + (c.reverse ? -1:1)*(amount-c.envelope.base);
  }
  return c.offset + (c.reverse ? -1:1)*amount;
}

export function snap(t, p, px, exclude) {
  const markers = [0,...p.beats,...p.clips.filter(c=>c.id!==exclude).flatMap(c=>[c.start,end(c)])];
  const nearest = markers.reduce((a,b)=>Math.abs(a-t)<Math.abs(b-t)?a:b, Math.round(t*p.fps)/p.fps);
  const edges = markers.filter(k=>Math.abs(k-t)<8/px);
  return Math.max(0,edges.length?edges.reduce((a,b)=>Math.abs(a-t)<Math.abs(b-t)?a:b):nearest);
}
export const available = (p,c) => p.tracks.find(t=>t.id===c.track);
export const active = (p,t) => p.clips.filter(c=>t>=c.start && t<end(c) && !available(p,c)?.hidden);
export const editable = (p,c) => c && !available(p,c)?.locked;

function sliceKeys(c, from, to) {
  return Object.fromEntries(Object.entries(c.keys).filter(([,ks])=>ks.length).map(([k,ks])=>[k,[
    {t:0,v:value(c,k,from),ease:'linear'},
    ...ks.filter(q=>q.t>from && q.t<to).map(q=>({...q,t:q.t-from})),
    {t:to-from,v:value(c,k,to),ease:ks.find(q=>q.t>=to)?.ease ?? 'linear'},
  ]]));
}

export function trim(c, from, to) {
  if (to-from < .019 || from<0 || to>c.duration+.0001) throw new Error('Trim range must remain inside this clip.');
  const offset = sourceTime(c,c.start+from);
  let envelope = c.envelope;
  if (envelope?.keys.length) {
    const origin=(envelope.origin??0)+from;
    const base=(envelope.base??0)+Math.abs(offset-c.offset);
    envelope={...envelope,origin,base};
  }
  return {...c, start:c.start+from, offset, duration:to-from, keys:sliceKeys(c,from,to), envelope,
    fadeIn:from===0?c.fadeIn:0, fadeOut:to===c.duration?c.fadeOut:0,
    transition:from===0?c.transition:'none', transitionOut:to===c.duration?c.transitionOut:'none'};
}

export function split(p, clipId, t) {
  const c=p.clips.find(c=>c.id===clipId);
  if(!editable(p,c) || t-c.start < 1/p.fps-.0001 || end(c)-t < 1/p.fps-.0001) throw new Error('Put the playhead at least one frame inside an unlocked clip.');
  const left=trim(c,0,t-c.start), right={...trim(c,t-c.start,c.duration),id:id()};
  p.clips.splice(p.clips.indexOf(c),1,left,right);
  return right.id;
}

export function opacityAt(c, local) {
  const progress = (name,d) => name==='none' ? 1 : easing(clamp(d/Math.min(c.transitionTime,c.duration/2),0,1),'in-out');
  return [progress(c.transition,local),progress(c.transitionOut,c.duration-local)];
}
export function volumeAt(c, local) {
  return c.muted ? 0 : Math.max(0,value(c,'volume',local)) *
    (c.fadeIn ? clamp(local/c.fadeIn,0,1) : 1) * (c.fadeOut ? clamp((c.duration-local)/c.fadeOut,0,1) : 1);
}

export class History {
  previous=[];
  next=[];
  constructor(p){this.project=p;}
  change(fn){const next=structuredClone(this.project); const result=fn(next); this.previous.push(this.project);if(this.previous.length>45)this.previous.shift();this.next=[];this.project=next; return result;}
  undo(){if(!this.previous.length)return false;this.next.push(this.project);this.project=this.previous.pop();return true;}
  redo(){if(!this.next.length)return false;this.previous.push(this.project);this.project=this.next.pop();return true;}
}

const str = (v, max) => typeof v==='string' && v.length <= max;
const num = (v, min, max) => Number.isFinite(v) && v>=min && v<=max;
const ident = v => typeof v==='string' && /^[a-z0-9-]{1,70}$/i.test(v);
const rgb = v => typeof v==='string' && /^#[0-9a-f]{6}$/i.test(v);
const kinds=['video','audio','image','font','text'];
const bool = v => typeof v==='boolean';
const keyList=(ks,min,max)=>Array.isArray(ks)&&ks.length<=100&&ks.every((k,i)=>k&&num(k.t,0,3600)&&num(k.v,min,max)&&eases.includes(k.ease)&&(!i||k.t>ks[i-1].t)&&
  (k.handles===undefined||Array.isArray(k.handles)&&k.handles.length===4&&k.handles.every((v,j)=>num(v,j%2?-1:0,j%2?2:1))));
export function validateProject(p){
  if(!p||p.version!==1||!ident(p.id)||!str(p.name,100)||!Number.isFinite(p.updated)||!['16:9','9:16','1:1','4:3'].includes(p.ratio)||![24,30,60].includes(p.fps)||
    !Array.isArray(p.media)||p.media.length>150||!Array.isArray(p.tracks)||!p.tracks.length||p.tracks.length>12||!Array.isArray(p.clips)||p.clips.length>300||
    !Array.isArray(p.beats)||p.beats.length>4000||!p.beats.every(t=>num(t,0,3600)))throw new Error('Unsupported or invalid project file.');
  for(const list of [p.media,p.tracks,p.clips])if(new Set(list.map(x=>x?.id)).size!==list.length||!list.every(x=>ident(x?.id)))throw new Error('Invalid project item IDs.');
  if(!p.media.every(m=>str(m.name,220)&&kinds.slice(0,4).includes(m.kind)&&num(m.duration,0,3600)&&
    (m.demo===undefined||['night','sound','city-motion'].includes(m.demo))&&(m.folder===undefined||str(m.folder,100))))throw new Error('Invalid media entries.');
  if(!p.tracks.every(t=>str(t.name,50)&&['visual','audio'].includes(t.type)))throw new Error('Invalid track.');
  for(const c of p.clips){
    const tr=available(p,c), media=p.media.find(m=>m.id===c.media);
    if(!tr||!kinds.includes(c.kind)||c.kind==='font'||(c.kind==='audio')!==(tr.type==='audio')||
      (c.kind!=='text'&&(!media||media.kind!==c.kind&&!(c.kind==='audio'&&media.kind==='video')))||
      !num(c.start,0,3600)||!num(c.duration,.019,3600)||end(c)>3600||!num(c.offset,0,3600)||!num(c.rate,.1,8)||
      !str(c.name,220)||!str(c.text,800)||!str(c.font,100)||!num(c.textSize,1,50)||!rgb(c.color)||
      !['reverse','freeze','motion','outline','shadow','typewriter','invert','muted','normalize'].every(k=>bool(c[k]))||
      !num(c.bass,-14,18)||!num(c.echo,0,.7)||!num(c.fadeIn,0,30)||!num(c.fadeOut,0,30)||!num(c.maskSize,.05,1)||
      !['none','rect','circle','polygon'].includes(c.mask)||!blends.includes(c.blend)||!transitions.includes(c.transition)||!transitions.includes(c.transitionOut)||
      !num(c.transitionTime,.05,5)||!c.props||!Object.entries(fields).every(([k,[,min,max]])=>num(c.props[k]??(gradeFields.includes(k)?defaults[k]:NaN),min,max))||!c.keys||
      !Object.entries(c.keys).every(([k,ks])=>Object.hasOwn(fields,k)&&keyList(ks,fields[k][1],fields[k][2]))||
      !Array.isArray(c.effects)||c.effects.length>8||!c.effects.every(e=>e&&effects.includes(e.name)&&num(e.amount,0,2))||
      c.envelope!==null&&(!c.envelope||!keyList(c.envelope.keys,.1,8)||!num(c.envelope.origin,0,3600)||!num(c.envelope.base,0,28800)))
      throw new Error('Invalid clip settings.');
  }
  if(p.aiMemory!==undefined&&!str(p.aiMemory,500))throw new Error('Invalid project preferences.');
  if(p.aiPresets!==undefined&&(!Array.isArray(p.aiPresets)||p.aiPresets.length>30||!p.aiPresets.every(s=>s&&str(s.name,50)&&Array.isArray(s.effects)&&s.effects.length<=8&&s.effects.every(e=>e&&effects.includes(e.name)&&num(e.amount,0,2)))))throw new Error('Invalid effect presets.');
  if(p.aiExport!==undefined&&(!p.aiExport||!['16:9','9:16','1:1','4:3'].includes(p.aiExport.ratio)||![24,30,60,120].includes(p.aiExport.fps)||![480,720,1080,1440,2160].includes(p.aiExport.height)||!['webm','mp4'].includes(p.aiExport.format)||!num(p.aiExport.mbps,.25,60)))throw new Error('Invalid export preset.');
  // Older project packages omit new color controls. Migrate only after validation.
  for(const c of p.clips)for(const k of gradeFields)c.props[k]??=defaults[k];
  return p;
}
