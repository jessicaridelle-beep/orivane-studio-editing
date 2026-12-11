import { available, blends, clamp, clip, eases, editable, effects, end, fields, id, putKey, sourceTime, split, transitions, trim, validateProject } from './model.js';

const number=(lo,hi)=>v=>Number.isFinite(v)&&v>=lo&&v<=hi;
const text=max=>v=>typeof v==='string'&&v.length<=max;
const one=values=>v=>values.includes(v);
const optional=rule=>v=>v===undefined||rule(v);
const identifier=v=>typeof v==='string'&&/^[a-z0-9-]{1,70}$/i.test(v);
const time=number(0,3600), rate=number(.1,8), flag=v=>typeof v==='boolean';
const key=v=>typeof v==='string'&&Object.hasOwn(fields,v);
const handles=v=>Array.isArray(v)&&v.length===4&&v.every((n,i)=>number(i%2?-1:0,i%2?2:1)(n));
const curve={time,value:number(-1080,1080),ease:one(eases),handles:optional(handles)};
const stack=v=>Array.isArray(v)&&v.length>=1&&v.length<=8&&v.every(e=>record(e,{name:one(effects),amount:number(0,2)}));
const frame=v=>record(v,curve)&&rate(v.value);
const speeds=v=>Array.isArray(v)&&v.length>=2&&v.length<=20&&v.every((f,i)=>frame(f)&&(!i||f.time>v[i-1].time));
const prop={key,value:number(-1080,1080)};
const mask=one(['none','rect','circle','polygon']);
const tools={
  track:{ref:optional(identifier),name:text(50),kind:one(['visual','audio'])},
  insert:{id:identifier,ref:optional(identifier),track:optional(identifier),start:time,in:optional(time),duration:optional(number(.02,3600)),asAudio:optional(flag)},
  caption:{ref:optional(identifier),track:optional(identifier),start:time,duration:number(.02,3600),text:text(800),typewriter:optional(flag)},
  trim:{id:identifier,from:time,to:time},
  split:{id:identifier,time,ref:optional(identifier)}, pruneKeys:{id:identifier}, fitSource:{id:identifier}, move:{id:identifier,time,track:optional(identifier)},
  duplicate:{id:identifier,ref:optional(identifier),time}, remove:{id:identifier},
  timing:{id:identifier,rate:optional(rate),reverse:optional(flag),freeze:optional(flag),at:optional(time)},
  velocity:{id:identifier,points:speeds},
  keyframe:{id:identifier,key,...curve},
  property:{id:identifier,...prop},
  transition:{id:identifier,effect:one(transitions),duration:number(.05,5),out:optional(flag)},
  effect:{id:identifier,effect:one(effects),amount:number(0,2)},
  stack:{id:identifier,effects:stack,preset:optional(text(50))},
  text:{id:identifier,text:text(800),typewriter:optional(flag)},
  compose:{id:identifier,mask:optional(mask),size:optional(number(.05,1)),invert:optional(flag),blend:optional(one(blends))},
  audio:{id:identifier,volume:optional(number(0,2)),fadeIn:optional(number(0,30)),fadeOut:optional(number(0,30)),bass:optional(number(-14,18)),echo:optional(number(0,.7)),muted:optional(flag)},
  export:{ratio:one(['16:9','9:16','1:1','4:3']),fps:one([24,30,60,120]),height:one([480,720,1080,1440,2160]),format:one(['webm','mp4']),mbps:number(.25,60)},
};
function record(obj,rules){
  return obj&&typeof obj==='object'&&!Array.isArray(obj)&&Object.keys(obj).every(k=>Object.hasOwn(rules,k))&&
    Object.entries(rules).every(([k,check])=>check(obj[k]));
}
export function validateOperations(plan){
  if(!Array.isArray(plan)||!plan.length||plan.length>100)throw new Error('Expected 1–100 editing operations.');
  return plan.map(op=>{
    if(!op||!Object.hasOwn(tools,op.type)||!record(op,{type:one([op.type]),...tools[op.type]}))throw new Error('Unsupported or invalid edit operation.');
    if(['property','keyframe'].includes(op.type)&&!number(fields[op.key][1],fields[op.key][2])(op.value))throw new Error('Property value is out of range.');
    return structuredClone(op);
  });
}
function track(p,type,target){
  const found=target?p.tracks.find(t=>t.id===target):p.tracks.find(t=>t.type===type&&!t.locked);
  if(!found||found.type!==type||found.locked)throw new Error('A matching unlocked track is required.');
  return found.id;
}
function fit(p,c){
  if(!['video','audio'].includes(c.kind))return;
  const m=p.media.find(m=>m.id===c.media);
  if(c.offset>m.duration+.001)throw new Error('A clip starts beyond its source.');
  if(c.freeze)return;
  const last=sourceTime(c,end(c));
  if(last>=-.001&&last<=m.duration+.001)return;
  let lo=0,hi=c.duration;
  for(let i=0;i<24;i++){
    const mid=(lo+hi)/2,t=sourceTime(c,c.start+mid);
    if(t<0||t>m.duration)hi=mid;else lo=mid;
  }
  if(lo<.02)throw new Error('The requested speed leaves no playable clip.');
  c.duration=lo;
}
export function applyPlan(p,plan,audit){
  const artifacts={export:null,presets:[]}, refs=new Map();
  const reserve=(alias,real)=>{
    if(!alias)return;
    if(refs.has(alias)||p.clips.some(c=>c.id===alias)||p.tracks.some(t=>t.id===alias)||p.media.some(m=>m.id===alias))throw Error('An operation reference is already in use.');
    refs.set(alias,real);
  };
  const lookup=alias=>refs.get(alias)??alias;
  for(const [index,op] of validateOperations(plan).entries()){
    const entry={number:index+1,operation:op.type,state:'checked'};
    try {
    if(op.type==='track'){const trackId=id();reserve(op.ref,trackId);const row={id:trackId,name:op.name||'AI layer',type:op.kind};op.kind==='visual'?p.tracks.unshift(row):p.tracks.push(row);continue;}
    if(op.type==='export'){const {type,...options}=op;artifacts.export=options;continue;}
    if(op.type==='insert'||op.type==='caption'){
      const m=p.media.find(m=>m.id===op.id);
      if(op.type==='insert'&&(!m||m.kind==='font'||op.asAudio&&m.kind!=='video'))throw new Error('Media must be imported locally first.');
      const kind=op.type==='caption'?'text':op.asAudio?'audio':m.kind;
      const defaultTrack=kind==='text'&&p.tracks.some(t=>t.id==='titles'&&!t.locked)?'titles':undefined;
      const offset=op.in??0;
      const c=clip({track:track(p,kind==='audio'?'audio':'visual',lookup(op.track)??defaultTrack),kind,
        name:m?.name??(op.text.slice(0,55)||'Caption'),...(m?{media:m.id}:{}),start:op.start,offset,
        duration:op.duration??(kind==='image'?4:m.duration-offset),text:op.text??'',typewriter:op.typewriter??false});
      if(kind==='text'){c.props.y=27;c.textSize=7;c.outline=true;}
      fit(p,c);reserve(op.ref,c.id);p.clips.push(c);continue;
    }
    const c=p.clips.find(x=>x.id===lookup(op.id));
    if(!editable(p,c))throw new Error('A planned clip is missing or locked.');
    if(op.type==='split')reserve(op.ref,split(p,c.id,op.time));
    if(op.type==='pruneKeys')for(const k of Object.keys(c.keys))c.keys[k]=c.keys[k].filter(f=>f.t<=c.duration+.001);
    if(op.type==='fitSource'){fit(p,c);for(const k of Object.keys(c.keys))c.keys[k]=c.keys[k].filter(f=>f.t<=c.duration+.001);}
    if(op.type==='trim')Object.assign(c,trim(c,op.from,op.to));
    if(op.type==='remove')p.clips.splice(p.clips.indexOf(c),1);
    if(op.type==='duplicate'){const clipId=id();reserve(op.ref,clipId);p.clips.push({...structuredClone(c),id:clipId,start:op.time});}
    if(op.type==='move'){c.start=op.time;if(op.track)c.track=track(p,c.kind==='audio'?'audio':'visual',lookup(op.track));}
    if(op.type==='property')c.props[op.key]=op.value;
    if(op.type==='keyframe'){
      if(op.time>c.duration+.001)throw new Error('A keyframe is outside its clip.');
      putKey(c,op.key,op.time,op.value,op.ease,op.handles);
    }
    if(op.type==='transition'){c[op.out?'transitionOut':'transition']=op.effect;c.transitionTime=op.duration;}
    if(op.type==='text'){if(c.kind!=='text')throw new Error('Expected a text clip.');c.text=op.text;if(op.typewriter!==undefined)c.typewriter=op.typewriter;}
    if(op.type==='effect'||op.type==='stack'||op.type==='compose'){if(c.kind==='audio')throw new Error('Select a visual clip for visual effects.');}
    if(op.type==='effect'){
      const fx=c.effects.find(e=>e.name===op.effect);
      if(fx)fx.amount=op.amount;else c.effects.push({name:op.effect,amount:op.amount});
    }
    if(op.type==='stack'){
      c.effects=op.effects;
      if(op.preset?.trim())artifacts.presets.push({name:op.preset,effects:op.effects});
    }
    if(op.type==='compose'){
      for(const field of ['mask','invert','blend'])if(op[field]!==undefined)c[field]=op[field];
      if(op.size!==undefined)c.maskSize=op.size;
    }
    if(op.type==='audio'){
      if(!['audio','video'].includes(c.kind))throw new Error('Select an audio or video clip.');
      for(const field of ['fadeIn','fadeOut','bass','echo','muted'])if(op[field]!==undefined)c[field]=op[field];
      if(op.volume!==undefined)c.props.volume=op.volume;
    }
    if(op.type==='timing'||op.type==='velocity'){
      if(!['audio','video'].includes(c.kind))throw new Error('Speed controls require source media.');
      if(op.type==='velocity'){
        if(op.points.at(-1).time>c.duration+.001)throw new Error('A velocity point is outside its clip.');
        c.envelope={origin:0,base:0,keys:op.points.map(({time,value,ease,handles})=>({t:time,v:value,ease,...(handles?{handles}:{})}))};
      }else{
        const m=p.media.find(x=>x.id===c.media);
        if(op.at!==undefined&&op.at>m.duration)throw new Error('Source timestamp is out of range.');
        if(op.at!==undefined)c.offset=op.at;
        else if(op.reverse!==undefined&&c.reverse!==op.reverse)c.offset=clamp(sourceTime(c,end(c)),0,m.duration);
        if(op.reverse!==undefined)c.reverse=op.reverse;
        if(op.freeze!==undefined)c.freeze=op.freeze;
        if(op.rate!==undefined){c.rate=op.rate;c.envelope=null;}
        else if(op.reverse!==undefined||op.at!==undefined)c.envelope=null;
      }
      fit(p,c);
    }
    } catch(error) {
      entry.state='rejected';entry.reason=error.message;
      throw new Error('Operation '+entry.number+' ('+entry.operation+'): '+error.message,{cause:error});
    } finally { audit?.push(entry); }
  }
  validateProject(p);
  return artifacts;
}

export const toolsPrompt=`Return JSON {"reply":"concise explanation","operations":[]} only. Operations target existing ids or a ref from an earlier track, insert, caption, split or duplicate operation. For example insert with ref shot-1, then keyframe with id shot-1. Tool fields: ${JSON.stringify(Object.fromEntries(Object.entries(tools).map(([k,v])=>[k,Object.keys(v)])))}. insert.id = local media ID, in = source seconds, start = timeline seconds. trim from/to, keyframe.time and velocity.points.time are clip-relative. velocity points are {"time":0,"value":1,"ease":"linear","handles":[.25,.1,.25,1]} (handles optional). keyframe uses same value/ease/handles. Effect names ${effects.join(', ')}. Transition names ${transitions.join(', ')}. Properties ${JSON.stringify(fields)}. No arbitrary code, URLs, outside access, or permissions. Do not claim to see objects or speech from metrics. For Automatic/Director create editable insert, caption and grading operations based on source evidence; omit unsupported instructions. For custom effects return a stack of 1–8 {"name":effect,"amount":0..2} with a preset name. For analysis and questions, use an empty operations array. No Markdown fences.`;

export function verifyTimeline(p,mediaIds){
  const result=[];
  const issue=(code,severity,id)=>result.push({code,severity,...(id?{id}:{})});
  for(const c of p.clips){
    const tr=available(p,c),m=p.media.find(m=>m.id===c.media);
    if(tr?.hidden)continue;
    if(c.kind!=='text'&&!mediaIds.has(c.media))issue('missing-media','error',c.id);
    if(m&&['video','audio'].includes(c.kind)&&[c.offset,sourceTime(c,end(c))].some(x=>x<-.001||x>m.duration+.051))issue('source-out-of-range','error',c.id);
    if(c.effects.some(f=>!effects.includes(f.name)))issue('unknown-effect','error',c.id);
    if(Object.values(c.keys).some(ks=>ks.some(k=>k.t>c.duration+.001)))issue('key-after-clip','warning',c.id);
    if(!tr?.muted&&!c.muted&&c.kind==='audio'&&c.freeze)issue('frozen-audio-silent','warning',c.id);
  }
  const visible=p.clips.filter(c=>['image','video'].includes(c.kind)&&!available(p,c)?.hidden).sort((a,b)=>a.start-b.start);
  let edge=0;
  for(const c of visible){if(c.start>edge+.08)issue('visual-gap','warning',c.id);edge=Math.max(edge,end(c));}
  for(const tr of p.tracks.filter(t=>!t.hidden)){
    const row=p.clips.filter(c=>c.track===tr.id).sort((a,b)=>a.start-b.start);
    for(let i=1;i<row.length;i++)if(row[i].start<end(row[i-1])-.02)issue('track-overlap','info',row[i].id);
  }
  return result;
}
