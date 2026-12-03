import { editable, clamp } from './model.js';
import { validateOperations } from './ai-tools.js';
export { validateOperations, applyPlan } from './ai-tools.js';
export function offlinePlan(input,project,selection){
  const prompt=input.toLowerCase();
  const clip=project.clips.find(c=>c.id===selection)??project.clips.find(c=>['image','video'].includes(c.kind));
  if(!editable(project,clip))throw new Error('Select an unlocked clip first.');
  const id=clip.id;
  const property=(key,value)=>({type:'property',id,key,value});
  const effect=(effect,amount)=>({type:'effect',id,effect,amount});
  if(/matrix|digital rain/.test(prompt))return [property('hue',58),effect('matrix',1),effect('vignette',.55)];
  if(/cinematic|dramatic/.test(prompt))return [property('contrast',1.22),property('saturation',.82),effect('vignette',.65),{type:'transition',id,effect:'fade',duration:.43}];
  if(/purple|neon|blue/.test(prompt))return [property('hue',34),property('saturation',1.3),effect('rgb',.38),effect('glow',.7)];
  if(/smooth.*transition|fade/.test(prompt))return [{type:'transition',id,effect:'fade',duration:.8}];
  if(/beat|music|sync/.test(prompt)&&project.beats.length){
    const closest=project.beats.reduce((a,b)=>Math.abs(a-clip.start)<Math.abs(b-clip.start)?a:b);
    return [{type:'move',id,time:clamp(closest,0,3300)}];
  }
  throw new Error('Limited offline presets understand cinematic, purple/neon, Matrix, fade and detected beat snapping.');
}

export async function askPlanner(endpoint,prompt,p,selection){
  const url=new URL(endpoint,location.href);
  if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)))throw new Error('Enter an HTTPS endpoint or a loopback endpoint during local development.');
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',
    body:JSON.stringify({prompt,selection, timeline:p.clips.map(({id,start,duration,kind})=>({id,start,duration,kind})).slice(0,100),beats:p.beats.slice(0,160)}),signal:AbortSignal.timeout(22000)});
  if(!r.ok)throw new Error('Planner returned HTTP '+r.status+'.');
  return validateOperations((await r.json()).operations);
}
