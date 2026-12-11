import { editable, clamp, end } from './model.js';
import { validateOperations } from './ai-tools.js';
import { animationPlan, gapPlan } from './studio-v2.js';
export { validateOperations, applyPlan } from './ai-tools.js';
export function offlinePlan(input,project,selection,playhead=0){
  const prompt=input.toLowerCase().trim();
  if(/^title\s*:\s*.+/i.test(input))return validateOperations([{type:'caption',start:playhead,duration:Math.min(3,3600-playhead),text:input.split(':').slice(1).join(':').trim()}]);
  const clip=project.clips.find(c=>c.id===selection)??project.clips.find(c=>['image','video'].includes(c.kind)&&editable(project,c));
  if(!editable(project,clip))throw new Error('Select an unlocked clip first.');
  const id=clip.id;
  const property=(key,value)=>({type:'property',id,key,value});
  const effect=(effect,amount)=>({type:'effect',id,effect,amount});
  const transition=(effect,duration=.45,out=false)=>({type:'transition',id,effect,duration,out});
  const amount=pattern=>{const m=prompt.match(pattern);return m?Number(m[1]):null;};
  const visual=clip.kind!=='audio';
  let plan;
  if(/^(close|remove) gaps(?: on (?:this|the) track)?$/.test(prompt))plan=gapPlan(project,clip.track);
  else if(/^split(?: clip)?(?: at playhead)?$/.test(prompt))plan=[{type:'split',id,time:playhead}];
  else if(/^split(?: clip)? at [\d.]+\s*s?$/.test(prompt))plan=[{type:'split',id,time:amount(/at ([\d.]+)/)}];
  else if(/^move(?: clip)? to [\d.]+\s*s?$/.test(prompt))plan=[{type:'move',id,time:amount(/to ([\d.]+)/)}];
  else if(/^trim(?: clip)? (?:from )?[\d.]+\s*(?:to|-)\s*[\d.]+\s*s?$/.test(prompt)){
    const [,from,to]=prompt.match(/([\d.]+)\s*(?:to|-)\s*([\d.]+)/);plan=[{type:'trim',id,from:+from,to:+to}];
  }else if(/^duplicate(?: clip)?$/.test(prompt))plan=[{type:'duplicate',id,time:end(clip)}];
  else if(/^(?:delete|remove)(?: selected)? clip$/.test(prompt))plan=[{type:'remove',id}];
  else if(/^reverse(?: clip)?$/.test(prompt))plan=[{type:'timing',id,reverse:true}];
  else if(/^freeze(?: frame| clip)?$/.test(prompt))plan=[{type:'timing',id,freeze:true}];
  else if(/^speed(?: clip)? (?:to )?[\d.]+x?$/.test(prompt))plan=[{type:'timing',id,rate:amount(/([\d.]+)x?$/)}];
  else if(/^mute(?: clip)?$/.test(prompt))plan=[{type:'audio',id,muted:true}];
  else if(/^unmute(?: clip)?$/.test(prompt))plan=[{type:'audio',id,muted:false}];
  else if(/^volume(?: to)? [\d.]+%$/.test(prompt))plan=[{type:'audio',id,volume:amount(/([\d.]+)%/)/100}];
  else if(/^audio fade(?: in| out)?$/.test(prompt))plan=[{type:'audio',id,fadeIn:.5,fadeOut:.7}];
  else if(visual){
    if(/matrix|digital rain/.test(prompt))plan=[property('hue',58),effect('matrix',1),effect('vignette',.55)];
    else if(/cinematic|dramatic/.test(prompt))plan=[property('contrast',1.22),property('saturation',.82),effect('vignette',.65),transition('fade',.43)];
    else if(/purple|neon|blue/.test(prompt))plan=[property('hue',34),property('saturation',1.3),effect('rgb',.38),effect('glow',.7)];
    else if(/glitch/.test(prompt))plan=[{type:'stack',id,preset:'Digital glitch',effects:[{name:'rgb',amount:.75},{name:'shake',amount:.6},{name:'scanlines',amount:.4}]},transition('flash',.18)];
    else if(/black and white|monochrome/.test(prompt))plan=[property('saturation',0),property('contrast',1.12)];
    else if(/warm|golden/.test(prompt))plan=[property('temperature',.30),property('saturation',1.12),property('contrast',1.06)];
    else if(/wipe transition/.test(prompt))plan=[transition('wipe',.65)];
    else if(/whip transition/.test(prompt))plan=[transition('whip',.35)];
    else if(/fade out/.test(prompt))plan=[transition('fade',.8,true)];
    else if(/smooth.*transition|fade/.test(prompt))plan=[transition('fade',.8)];
    else if(/(?:animate|add) (?:a )?(zoom|pulse|pan|spin)/.test(prompt))plan=animationPlan(clip,prompt.match(/(?:animate|add) (?:a )?(zoom|pulse|pan|spin)/)[1]);
  }
  if(!plan&&/beat|music|sync/.test(prompt)&&project.beats.length){
    const closest=project.beats.reduce((a,b)=>Math.abs(a-clip.start)<Math.abs(b-clip.start)?a:b);
    plan=[{type:'move',id,time:clamp(closest,0,3300)}];
  }
  if(!plan)throw new Error('Local commands support trim, split, move, duplicate, remove, reverse, freeze, speed, mute, volume, titles, close gaps, animate zoom/pulse/pan/spin, cinematic/glitch/color presets and beat snapping. For open-ended editing select a connected model.');
  return plan.length?validateOperations(plan):[];
}

export async function askPlanner(endpoint,prompt,p,selection){
  const url=new URL(endpoint,location.href);
  if(url.username||url.password||url.search||url.hash||!(url.protocol==='https:'||url.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(url.hostname)&&['127.0.0.1','localhost','[::1]'].includes(location.hostname)))throw new Error('Enter an HTTPS endpoint or a loopback endpoint during local development.');
  const r=await fetch(url,{method:'POST',headers:{'Content-Type':'application/json'},credentials:'omit',redirect:'error',
    body:JSON.stringify({prompt,selection, timeline:p.clips.map(({id,start,duration,kind})=>({id,start,duration,kind})).slice(0,100),beats:p.beats.slice(0,160)}),signal:AbortSignal.timeout(22000)});
  if(!r.ok)throw new Error('Planner returned HTTP '+r.status+'.');
  return validateOperations((await r.json()).operations);
}
