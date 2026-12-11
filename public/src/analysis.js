import { excludesMusic } from './ai-request.js';
const round=n=>Math.round(n*1000)/1000;
const clamp=(v,l,h)=>Math.max(l,Math.min(h,v));

export function pictureStats(data,width,height){
  const histogram=Array(16).fill(0), pixels=new Uint8Array(width*height);
  let dark=0, bright=0, sum=0, red=0,green=0,blue=0,contrast=0, center=0, outside=0, centerN=0;
  for(let i=0;i<pixels.length;i++){
    const at=i*4, r=data[at],g=data[at+1],b=data[at+2], y=Math.round(.2126*r+.7152*g+.0722*b);
    pixels[i]=y;sum+=y;red+=r;green+=g;blue+=b;histogram[y>>4]++;
    if(y<18)dark++;if(y>235)bright++;
    if(i%width)contrast+=Math.abs(y-pixels[i-1]);
    const x=i%width,z=Math.floor(i/width);
    if(x>width*.25&&x<width*.75&&z>height*.25&&z<height*.75){center+=y;centerN++;}else outside+=y;
  }
  const n=pixels.length;
  return {pixels,histogram:histogram.map(x=>x/n),light:round(sum/n/255),black:round(dark/n),clipped:round(bright/n),
    edge:round(contrast/n/255),centerBias:round((center/Math.max(1,centerN)-outside/Math.max(1,n-centerN))/255),
    rgb:[red,green,blue].map(x=>Math.round(x/n))};
}
export function frameDelta(a,b,w,h){
  if(!a)return {cut:0,motion:0,pan:[0,0]};
  const distance=a.histogram.reduce((n,x,i)=>n+Math.abs(x-b.histogram[i]),0)/2;
  const error=(dx,dy)=>{
    let sum=0,n=0;
    for(let y=4;y<h-4;y+=2)for(let x=4;x<w-4;x+=2){
      sum+=Math.abs(a.pixels[y*w+x]-b.pixels[(y+dy)*w+x+dx]);n++;
    }
    return sum/Math.max(1,n)/255;
  };
  const still=error(0,0);let lowest=still,pan=[0,0];
  for(const [x,y] of [[-3,0],[3,0],[0,-3],[0,3],[-2,-2],[-2,2],[2,-2],[2,2]]){
    const value=error(x,y);
    if(value<lowest-.008){lowest=value;pan=[x,y];}
  }
  const palette=a.rgb.reduce((n,value,i)=>n+Math.abs(value-b.rgb[i]),0)/765;
  return {cut:round(distance*.72+still*.92+palette*.3),motion:round(still),pan};
}
export function audioWindows(channel,rate,zero=0){
  const hop=Math.max(1,Math.round(rate*.025));
  const silent=[],peaks=[];let silenceAt=null,avg=0,lastPeak=-1;
  for(let i=0;i+hop<=channel.length;i+=hop){
    let energy=0;
    for(let j=i;j<i+hop;j+=4)energy+=channel[j]**2;
    const rms=Math.sqrt(energy/Math.ceil(hop/4)),t=zero+i/rate;
    if(rms<.013){silenceAt??=t;}
    else if(silenceAt!==null){if(t-silenceAt>=.3)silent.push([round(silenceAt),round(t)]);silenceAt=null;}
    if(rms>.10&&rms>avg*2.9&&t-lastPeak>.35){peaks.push([round(t),round(rms)]);lastPeak=t;}
    avg=avg*.93+rms*.07;
  }
  const tail=zero+channel.length/rate;
  if(silenceAt!==null&&tail-silenceAt>=.3)silent.push([round(silenceAt),round(tail)]);
  return {silent:silent.slice(0,45),peaks:peaks.slice(0,90)};
}
export function summarizeFrames(items){
  const cuts=[],moments=[],issues=[];
  let last=-1,black=null;
  for(const f of items){
    if(f.cut>.113&&f.t-last>.27){cuts.push([f.t,f.cut]);last=f.t;}
    if(f.motion>.035&&f.black<.88)moments.push([f.t,round(f.motion*.8+f.cut*.35)]);
    if(f.black>.94){black??=f.t;}else if(black!==null){issues.push([black,f.t]);black=null;}
  }
  if(black!==null)issues.push([black,items.at(-1).t]);
  return {cuts:cuts.slice(0,45),moments:moments.sort((a,b)=>b[1]-a[1]).slice(0,16),black:issues.slice(0,30),
    rhythm:cuts.length>1?round((cuts.at(-1)[0]-cuts[0][0])/(cuts.length-1)):null,
    frames:items.length,light:round(items.reduce((s,f)=>s+f.light,0)/(items.length||1)),
    edge:round(items.reduce((s,f)=>s+f.edge,0)/(items.length||1)),
    rgb:items.length?[0,1,2].map(i=>Math.round(items.reduce((s,f)=>s+f.rgb[i],0)/items.length)):null,
    samples:items.filter((_,i)=>i%Math.max(1,Math.ceil(items.length/18))===0).map(({t,light,clipped,centerBias,motion,pan})=>({t,light,clipped,centerBias,motion,pan}))};
}

// Use multiple measured scenes for a long single source, without inventing visual semantics.
export function shotWindows(media,analysis){
  if(media.kind==='image')return [[0,Math.min(4,media.duration||4)]];
  const stop=Math.min(media.duration,analysis.scannedSeconds??media.duration);
  const edges=[0,...(analysis.cuts??[]).map(x=>x[0]).filter(t=>t>.5&&t<stop-.5),stop].sort((a,b)=>a-b);
  const windows=[];
  for(let i=1;i<edges.length;i++)if(edges[i]-edges[i-1]>=.5)windows.push([edges[i-1],edges[i]]);
  const good=windows.filter(([a,b])=>(analysis.black??[]).reduce((n,[x,y])=>n+Math.max(0,Math.min(b,y)-Math.max(a,x)),0)<(b-a)*.75);
  return good.length?good:windows;
}
export function assemble(p, inputs, reference, prompt){
  const footage=inputs.filter(a=>['video','image'].includes(a.kind)&&!a.reference&&a.mediaId&&a.analysis);
  if(!footage.length)throw new Error('Analyze at least one source video or image first.');
  const music=excludesMusic(prompt)?null:inputs.find(a=>a.kind==='audio'&&!a.reference&&a.mediaId&&a.analysis);
  const beats=excludesMusic(prompt)?[]:music?.analysis.audio?.beats??p.beats;
  const v=p.tracks.find(t=>t.id==='video'&&!t.locked)??p.tracks.find(t=>t.type==='visual'&&!t.locked);
  const a=p.tracks.find(t=>t.type==='audio'&&!t.locked);
  if(!v||music&&!a)throw new Error('Automatic assembly needs unlocked video and audio tracks.');
  const purple=/blue|purple|violet|neon/i.test(prompt);
  const motion=/velocity|slow|speed|impact|ramp/i.test(prompt);
  const start=Math.max(0,...p.clips.map(c=>c.start+c.duration));
  const desired=clamp(reference?.rhythm||2.45,1.1,4.2);
  const sources=footage.flatMap(f=>{
    const media=p.media.find(m=>m.id===f.mediaId);if(!media)return [];
    const windows=shotWindows(media,f.analysis);
    return footage.length===1&&windows.length>1?windows.slice(0,8).map(window=>({...f,window})):[f];
  });
  const clipCount=Math.min(8,sources.length), ops=[], decorations=[];
  let cursor=0;
  for(const [i,f] of sources.slice(0,clipCount).entries()){
    const src=p.media.find(m=>m.id===f.mediaId);
    if(!src)continue;
    const window=f.window??[0,src.kind==='image'?Math.min(4,src.duration):Math.min(src.duration,f.analysis.scannedSeconds??src.duration)];
    const width=window[1]-window[0];
    if(width<.18)continue;
    const duration=Math.min(desired,width*.85, music?music.duration-cursor:Infinity,3600-start-cursor);
    if(duration<.18)break;
    const target=cursor+duration;
    const near=beats.filter(b=>b-cursor>.65&&b<=target+.29&&b-cursor<=width*.92);
    const boundary=i<clipCount-1&&near.length?near.reduce((a,b)=>Math.abs(a-target)<Math.abs(b-target)?a:b):target;
    const span=boundary-cursor;
    const dark=f.analysis.black??[];
    const good=f.analysis.moments?.filter(([t])=>t>=window[0]&&t<window[1]&&!dark.some(([a,b])=>t>=a&&t<=b));
    const event=good?.[0]?.[0]??(f.window?window[0]+width*.4:f.analysis.cuts?.[0]?.[0]??src.duration*.4);
    const videoIn=src.kind==='image'?0:clamp(event-span*.45,window[0],Math.max(window[0],window[1]-span));
    ops.push({type:'insert',id:src.id,ref:'auto-shot-'+i,track:v.id,start:start+cursor,in:videoIn,duration:span});
    decorations.push({index:ops.length-1,span,purple,motion,reference:!!reference});
    cursor=boundary;
  }
  if(!ops.length)throw Error('No usable shots fit the remaining timeline.');
  if(music&&cursor>.02)ops.push({type:'insert',id:music.mediaId,track:a.id,start,duration:Math.min(cursor,music.duration)});
  return {ops,decorations,beats:beats.filter(b=>b<=cursor).map(b=>b+start)};
}
