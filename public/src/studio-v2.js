import { clamp, editable } from './model.js';

// Repairs only known, reversible timeline defects; missing files require relink.
export function repairPlan(project, mediaIds, diagnostics){
  const ops=[], unresolved=[];
  for(const issue of diagnostics){
    const c=project.clips.find(x=>x.id===issue.id);
    if(!c||!editable(project,c)){unresolved.push(issue);continue;}
    if(issue.code==='key-after-clip')ops.push({type:'pruneKeys',id:c.id});
    else if(issue.code==='source-out-of-range'&&mediaIds.has(c.media)){
      const m=project.media.find(m=>m.id===c.media);
      if(!m||m.duration<.05){unresolved.push(issue);continue;}
      const offset=clamp(c.offset,0,m.duration), room=c.reverse?offset:m.duration-offset;
      if(c.freeze)ops.push({type:'timing',id:c.id,at:offset});
      else if(room<.02*c.rate)unresolved.push(issue);
      else ops.push({type:'fitSource',id:c.id});
    }else unresolved.push(issue);
  }
  return {operations:ops.slice(0,100),unresolved};
}

// A transcript is supplied by an actual speech-recognition service, not guessed from PCM.
export function transcriptCues(segments,duration){
  if(!Array.isArray(segments))throw Error('Transcription provider did not return timestamped segments.');
  return segments.flatMap(s=>{
    if(!s||typeof s.text!=='string'||!Number.isFinite(s.start)||!Number.isFinite(s.end))return [];
    const start=clamp(s.start,0,duration),stop=clamp(s.end,0,duration),text=s.text.trim().slice(0,800);
    return stop-start>=.02&&text?[{start,duration:stop-start,text}]:[];
  }).sort((a,b)=>a.start-b.start).slice(0,99);
}

export function timelineCaptions(cues,clip,playhead=0){
  // Map source timestamps onto a trimmed, constant-speed clip; nonlinear/reversed
  // speech cannot be reliably captioned automatically.
  if(clip&&(clip.reverse||clip.freeze||clip.envelope))throw Error('Automatic captions require a forward, constant-speed clip.');
  return cues.flatMap(c=>{
    const start=clip?Math.max(0,(c.start-clip.offset)/clip.rate):c.start;
    const stop=clip?Math.min(clip.duration,(c.start+c.duration-clip.offset)/clip.rate):c.start+c.duration;
    const at=(clip?.start??playhead)+start;
    return stop-start>=.02&&at+stop-start<=3600?[{type:'caption',start:at,duration:stop-start,text:c.text}]:[];
  });
}

export function silencePlan(c,silent){
  if(!['audio','video'].includes(c.kind)||c.reverse||c.freeze||c.envelope)throw Error('Silence cuts require a forward, constant-speed audio/video clip.');
  const exclusions=silent.map(([a,b])=>[clamp((a-c.offset)/c.rate,0,c.duration),clamp((b-c.offset)/c.rate,0,c.duration)]).filter(([a,b])=>b-a>=.3).sort((a,b)=>a[0]-b[0]);
  let edge=0;const keep=[];
  for(const [a,b] of exclusions){if(a-edge>=.05)keep.push([edge,a]);edge=Math.max(edge,b);}
  if(c.duration-edge>=.05)keep.push([edge,c.duration]);
  if(!exclusions.length)return [];
  if(!keep.length)throw Error('The scanned clip is entirely silent. Remove or mute it manually if intended.');
  if(keep.length>30)throw Error('Too many silence windows; trim the source range first.');
  const operations=[];
  for(let i=1;i<keep.length;i++)operations.push({type:'duplicate',id:c.id,ref:'silence-segment-'+i,time:c.start});
  let start=c.start;
  for(const [i,[from,to]] of keep.entries()){
    const id=i?'silence-segment-'+i:c.id;
    operations.push({type:'trim',id,from,to},{type:'move',id,time:start});start+=to-from;
  }
  return operations;
}

export function gapPlan(project, trackId){
  const track=project.tracks.find(t=>t.id===trackId);
  if(!track||track.locked||track.hidden)throw Error('Choose an unlocked visible track.');
  const clips=project.clips.filter(c=>c.track===trackId).sort((a,b)=>a.start-b.start);
  let edge=0,shift=0;const ops=[];
  for(const c of clips){
    // Preserve intentional overlapping layers/crossfades, close only positive gaps.
    const gap=c.start-shift-edge;if(gap>.02)shift+=gap;
    const start=Math.max(0,c.start-shift);
    if(Math.abs(start-c.start)>.0001)ops.push({type:'move',id:c.id,time:start});
    edge=Math.max(edge,start+c.duration);
  }
  return ops;
}

export function animationPlan(c,name){
  const keys=(key,values)=>values.map(([t,value])=>({type:'keyframe',id:c.id,key,time:c.duration*t,value,ease:'in-out'}));
  if(name==='zoom')return keys('scale',[[0,Math.max(.05,c.props.scale*.94)],[1,Math.min(6,c.props.scale*1.12)]]);
  if(name==='pulse')return keys('scale',[[0,c.props.scale],[.5,Math.min(6,c.props.scale*1.16)],[1,c.props.scale]]);
  if(name==='pan')return keys('x',[[0,clamp(c.props.x-10,-100,100)],[1,clamp(c.props.x+10,-100,100)]]);
  if(name==='spin')return keys('rotation',[[0,c.props.rotation],[1,clamp(c.props.rotation+360,-1080,1080)]]);
  throw Error('Unknown animation preset.');
}

export function audioReport(channels,rate){
  let peak=0,sum=0,clipped=0,count=0;
  for(const ch of channels)for(let i=0;i<ch.length;i++){
    const n=Math.abs(ch[i]);peak=Math.max(peak,n);sum+=n*n;clipped+=n>=.999;count++;
  }
  const rms=Math.sqrt(sum/Math.max(1,count));
  return {peakDb:Math.max(-120,20*Math.log10(peak||1e-6)),rmsDb:Math.max(-120,20*Math.log10(rms||1e-6)),clippedFraction:clipped/Math.max(1,count),channels:channels.length,sampleRate:rate};
}
