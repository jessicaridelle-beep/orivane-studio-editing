import { encodeWav, monoResample } from './media-tools.js';
import { audioReport } from './studio-v2.js';
import { audioWindows, frameDelta, pictureStats, summarizeFrames } from './analysis.js';
import {
  ALL_FORMATS, AudioSample, AudioSampleSink, AudioSampleSource, BlobSource, BufferTarget, CanvasSink,
  CanvasSource, Input, Mp4OutputFormat, Output, WebMOutputFormat, canEncodeAudio, canEncodeVideo,
} from '../vendor/mediabunny.min.mjs';
import { active, clamp, length, sourceTime } from './model.js';
import { Compositor } from './compositor.js';
import { analyzeAudio, mixBlock, sampleRate } from './audio.js';

const maxMixBytes=220_000_000;
const encoders={mp4:{video:['avc','hevc'],audio:'aac'},webm:{video:['vp9','vp8','av1'],audio:'opus'}};
let canceled=false, output;

async function capabilities(settings){
  const video={},audio={},hardware={};
  for(const [format,group] of Object.entries(encoders)){
    video[format]=[];hardware[format]=[];
    for(const codec of group.video){
      try{const config={width:settings.width,height:settings.height,bitrate:settings.bitrate};
        if(await canEncodeVideo(codec,config)){video[format].push(codec);if(await canEncodeVideo(codec,{...config,hardwareAcceleration:'prefer-hardware'}).catch(()=>false))hardware[format].push(codec);}}
      catch{ /* unsupported encoder */ }
    }
    try{audio[format]=await canEncodeAudio(group.audio,{numberOfChannels:2,sampleRate,bitrate:settings.audio});}
    catch{audio[format]=false;}
  }
  return {video,audio,hardware};
}
const inputFor=blob=>new Input({source:new BlobSource(blob),formats:ALL_FORMATS});
function ensureLive(){if(canceled)throw new DOMException('Export canceled','AbortError');}
async function decodeAudio(input, from=0, to=300, maxBytes=maxMixBytes){
  const track=await input.getPrimaryAudioTrack();
  if(!track)return null;
  if(!await track.canDecode())throw new Error('An audio codec in the timeline cannot be decoded by this browser.');
  const sink=new AudioSampleSink(track);
  const rate=track.sampleRate, count=Math.min(2,track.numberOfChannels), frames=Math.ceil((to-from)*rate);
  if(!Number.isFinite(frames)||frames<1||frames*count*4>maxBytes)throw new Error('Decoded audio exceeds the export memory budget. Export a shorter section.');
  const channels=Array.from({length:count},()=>new Float32Array(frames));
  let peak=0;
  for await (const sample of sink.samples(Math.max(0,from-.25),to)){
    try{
      ensureLive();
      const p=Math.round((sample.timestamp-from)*rate), sourceOffset=Math.max(0,-p), n=Math.min(sample.numberOfFrames-sourceOffset,frames-Math.max(0,p));
      if(n<=0)continue;
      for(let ch=0;ch<count;ch++){
        const data=new Float32Array(n);
        sample.copyTo(data,{planeIndex:ch,format:'f32-planar',frameOffset:sourceOffset,frameCount:n});
        channels[ch].set(data,Math.max(0,p));
        for(let i=0;i<data.length;i++)peak=Math.max(peak,Math.abs(data[i]));
      }
    }finally{sample.close();}
  }
  return {channels,rate,peak,start:from};
}
function requestedTimes(c,total,fps,limit){
  return (function*(){
    for(let frame=Math.max(0,Math.ceil(c.start*fps-.00001));frame<Math.min(total,Math.ceil((c.start+c.duration)*fps-.00001));frame++){
      const t=frame/fps;
      yield clamp(sourceTime(c,t),0,Math.max(.001,limit-1/fps/2));
    }
  })();
}

async function generate(p, files, opts){
  canceled=false;
  const duration=length(p);
  if(duration<.02||duration>300)throw new Error('Exports support timelines from one frame to five minutes.');
  const checks=await capabilities(opts);
  if(!checks.video[opts.format]?.includes(opts.codec))throw new Error('The requested video encoder or dimensions are unsupported.');
  const activeInputs=new Set(p.clips.filter(c=>c.kind!=='text'&&!p.tracks.find(t=>t.id===c.track)?.hidden).map(c=>c.media));
  const blobs=new Map(files);
  const inputs=new Map(), visuals=new Map(), vf=new Map(), mixed=new Map();
  let bytes=0;
  try{
    for(const media of p.media){
      if(!activeInputs.has(media.id)&&media.kind!=='font')continue;
      const file=blobs.get(media.id);
      if(!file)throw new Error('Missing media: '+media.name+'. Relink it before exporting.');
      if(media.kind==='font'){
        const font=await new FontFace('orivane-'+media.id,await file.arrayBuffer()).load();
        self.fonts.add(font);
      }else if(media.kind==='image') {
        visuals.set(media.id,await createImageBitmap(file));
      }else inputs.set(media.id,inputFor(file));
    }
    const audioIds=new Set(p.clips.filter(c=>!c.muted&&!c.freeze&&!p.tracks.find(t=>t.id===c.track)?.muted&&!p.tracks.find(t=>t.id===c.track)?.hidden&&['audio','video'].includes(c.kind)).map(c=>c.media));
    for(const mediaId of audioIds){
      const inFile=inputs.get(mediaId);
      const media=p.media.find(m=>m.id===mediaId);
      if(!inFile||!media)continue;
      const uses=p.clips.filter(c=>c.media===mediaId&&['audio','video'].includes(c.kind));
      const times=uses.flatMap(c=>[c.offset,sourceTime(c,c.start+c.duration)]);
      const from=Math.max(0,Math.min(...times)-.04), to=Math.min(media.duration+.06,Math.max(...times)+.04);
      if(to<=from)continue;
      const decoded=await decodeAudio(inFile,from,to,maxMixBytes-bytes);
      if(decoded){mixed.set(mediaId,decoded);bytes+=decoded.channels.reduce((sum,c)=>sum+c.byteLength,0);}
      self.postMessage({type:'status',text:'Preparing audio tracks'});
    }
    if(mixed.size&&!checks.audio[opts.format])throw new Error('This browser cannot encode '+encoders[opts.format].audio.toUpperCase()+' audio. Pick a different container.');
    const canvas=new OffscreenCanvas(opts.width,opts.height), compositor=new Compositor(canvas);
    const target=new BufferTarget();
    output=new Output({format:opts.format==='mp4'?new Mp4OutputFormat({fastStart:'in-memory'}):new WebMOutputFormat(),target});
    const hardwareAcceleration=checks.hardware[opts.format]?.includes(opts.codec)?'prefer-hardware':'no-preference';
    self.postMessage({type:'status',text:hardwareAcceleration==='prefer-hardware'?'Encoder: hardware preferred (browser chooses actual implementation)':'Encoder: automatic acceleration'});
    const video=new CanvasSource(canvas,{codec:opts.codec,bitrate:opts.bitrate,hardwareAcceleration,keyFrameInterval:2});
    output.addVideoTrack(video,{frameRate:opts.fps});
    let audio;
    if(mixed.size){audio=new AudioSampleSource({codec:encoders[opts.format].audio,bitrate:opts.audio});output.addAudioTrack(audio);}
    const total=Math.ceil(duration*opts.fps-.00001);
    for(const c of p.clips.filter(c=>c.kind==='video'&&!p.tracks.find(t=>t.id===c.track)?.hidden)){
      const input=inputs.get(c.media), track=await input?.getPrimaryVideoTrack();
      if(!track||!await track.canDecode())throw new Error('Cannot decode '+c.name+' using WebCodecs.');
      const media=p.media.find(m=>m.id===c.media);
      const sink=new CanvasSink(track,{poolSize:0});
      vf.set(c.id,{sink,duration:media.duration,iterator:!c.reverse?sink.canvasesAtTimestamps(requestedTimes(c,total,opts.fps,media.duration)):null});
    }
    ensureLive();await output.start();
    let audioFrame=0;
    const filters=new Map();
    const block=4800, audioFrames=Math.round(total/opts.fps*sampleRate);
    for(let frame=0;frame<total;frame++){
      ensureLive();
      const t=frame/opts.fps, live=new Map(visuals);
      for(const c of active(p,t)){
        if(c.kind!=='video')continue;
        const v=vf.get(c.id);
        const pic=v.iterator?(await v.iterator.next()).value:
          await v.sink.getCanvas(clamp(sourceTime(c,t),0,Math.max(.001,v.duration-1/opts.fps/2)));
        if(pic)live.set(c.id,pic.canvas);
      }
      compositor.paint(p,t,live);
      await video.add(t,1/opts.fps);
      if(audio){
        const next=Math.min(audioFrames,Math.floor((frame+1)*sampleRate/opts.fps));
        while(audioFrame<next && (next-audioFrame>=block || frame===total-1)){
          const size=Math.min(block,next-audioFrame);
          const sample=new AudioSample({data:mixBlock(p,mixed,audioFrame,size,filters),format:'f32-planar',numberOfChannels:2,sampleRate,timestamp:audioFrame/sampleRate});
          try{await audio.add(sample);}finally{sample.close();}
          audioFrame+=size;
        }
      }
      if(frame%5===0)self.postMessage({type:'progress',done:frame+1,total});
      if(frame%3===0)await new Promise(r=>setTimeout(r,0));
    }
    video.close();audio?.close();ensureLive();await output.finalize();
    self.postMessage({type:'done',buffer:target.buffer,mime:opts.format==='mp4'?'video/mp4':'video/webm'},[target.buffer]);
  }finally{
    for(const v of vf.values())await v.iterator?.return?.();
    for(const image of visuals.values())image.close();
    for(const input of inputs.values())input.dispose();
    if(output&&['pending','started','finalizing'].includes(output.state))await output.cancel().catch(()=>{});
    output=null;
  }
}

async function inspectMedia(data){
  const {blob,kind,id}=data, maxTime=Math.min(120,data.duration||120);
  const maxFrames=120, width=80,height=48;
  const canvas=new OffscreenCanvas(width,height), ctx=canvas.getContext('2d',{willReadFrequently:true});
  const sampleFrames=[];
  const announce=(stage,done,total)=>self.postMessage({type:'scan-progress',id,stage,done,total});
  let last, frames=[];
  const add= (source,t)=>{
    ctx.drawImage(source,0,0,width,height);
    const picture=pictureStats(ctx.getImageData(0,0,width,height).data,width,height);
    const {pixels,histogram,...summary}=picture;
    frames.push({t:Math.round(t*1000)/1000,...summary,...frameDelta(last,picture,width,height)});
    last=picture;
  };
  const contact=(source,t)=>{const canvas=new OffscreenCanvas(320,180);canvas.getContext('2d').drawImage(source,0,0,320,180);sampleFrames.push({t,canvas});};
  let audio=null, audioIssue=null;
  if(kind==='image'){
    const image=await createImageBitmap(blob);
    try{add(image,0);contact(image,0);}finally{image.close();}
  }else{
    const input=inputFor(blob);
    try{
      const video=await input.getPrimaryVideoTrack();
      if(kind==='video'){
        if(!video||!await video.canDecode())throw new Error('This video codec cannot be decoded in the analysis worker.');
        const sink=new CanvasSink(video,{width:320,height:180,fit:'contain',poolSize:2});
        const start=Math.min(.025,maxTime/4), span=Math.max(.02,maxTime-.08);
        const count=Math.max(3,Math.min(maxFrames,Math.ceil(span/.28)));
        const times=Array.from({length:count},(_,i)=>start+span*i/count);
        let i=0;
        for await(const frame of sink.canvasesAtTimestamps(times)){
          if(frame){
            add(frame.canvas,times[i]);
            if(sampleFrames.length<7&&(i===0||i%Math.ceil(count/6)===0))contact(frame.canvas,times[i]);
          }
          if(++i%5===0)announce('Video analysis',i,count);
        }
        // Refine the timestamps around stronger coarse cuts.
        for(const [cut] of summarizeFrames(frames).cuts.slice(0,7)){
          const step=span/count;
          const fine=Array.from({length:6},(_,i)=>Math.max(0,cut-step+i*step/5));
          const old=frames;
          frames=[];last=null;
          let index=0;
          for await(const frame of sink.canvasesAtTimestamps(fine)){if(frame)add(frame.canvas,fine[index]);index++;}
          const best=frames.slice(1).sort((a,b)=>b.cut-a.cut)[0];
          frames=old.map(f=>f.t===cut&&best?.cut>.15?{...f,t:best.t}:f).sort((a,b)=>a.t-b.t);
        }
      }
      announce('Audio analysis',0,1);
      try{
        const wave=await decodeAudio(input,0,maxTime,100_000_000);
        if(wave){
          const {silent,peaks:transients}=audioWindows(wave.channels[0],wave.rate);
          audio={...analyzeAudio(wave.channels[0],wave.rate),...audioReport(wave.channels,wave.rate),silent,transients};
        }
      }catch(error){if(kind==='audio')throw error;audioIssue=error.message;}
    }finally{input.dispose();}
  }
  const evidence=await Promise.all(sampleFrames.map(async f=>({time:f.t,blob:await f.canvas.convertToBlob({type:'image/jpeg',quality:.72})})));
  self.postMessage({type:'scan-result',id,analysis:{...summarizeFrames(frames),audio,audioIssue,scannedSeconds:kind==='image'?0:maxTime},evidence});
}

self.onmessage=async({data})=>{
  try{
    if(data.type==='extract-wav'){
      const input=inputFor(data.blob);
      try{
        const from=clamp(data.from??0,0,data.duration),duration=Math.min(120,data.duration-from,data.span??120);
        if(duration<.02)throw Error('Selected audio range is empty.');
        const decoded=await decodeAudio(input,from,from+duration,100_000_000);
        if(!decoded)throw Error('No audio stream to transcribe.');
        const wav=encodeWav([monoResample(decoded.channels,decoded.rate)]);
        self.postMessage({type:'wav',id:data.id,wav,duration,from});
      }finally{input.dispose();}
      return;
    }
    if(data.type==='scan'){await inspectMedia(data);return;}
    if(data.type==='cancel'){canceled=true;return;}
    if(data.type==='probe'){self.postMessage({type:'probe',id:data.id,...await capabilities(data.settings)});return;}
    if(data.type==='analyze'){
      const input=inputFor(data.blob);
      try{
        const decoded=await decodeAudio(input,0,Math.min(data.duration,180));
        if(!decoded)throw new Error('This file has no audio track.');
        self.postMessage({type:'analysis',id:data.id,...analyzeAudio(decoded.channels[0],decoded.rate)});
      }finally{input.dispose();}
      return;
    }
    if(data.type==='export')await generate(data.project,data.files,data.settings);
  }catch(error){self.postMessage({type:'error',id:data.id,message:error.message||'Unexpected worker failure.',canceled:error.name==='AbortError'});}
};
