import test from 'node:test';
import assert from 'node:assert/strict';
import { clip, project, validateProject, sourceTime, History, value } from '../public/src/model.js';
import { offlinePlan } from '../public/src/planner.js';
import { applyPlan, validateOperations, verifyTimeline } from '../public/src/ai-tools.js';
import { repairPlan, timelineCaptions, transcriptCues, silencePlan, audioReport } from '../public/src/studio-v2.js';
import { gradePixel, hasGrade, neutralGrade } from '../public/src/grade.js';
import { assemble } from '../public/src/analysis.js';
import { encodeWav, designSound, monoResample } from '../public/src/media-tools.js';
import { createPlanner } from '../server/ai.mjs';
import { createServer } from 'node:http';
const sample=()=>{
  const p=project();p.media=[{id:'m',name:'source.mp4',kind:'video',duration:10}];
  p.clips=[clip({id:'video-1',track:'video',media:'m',kind:'video',name:'Video',duration:5,start:0})];return p;
};
test('local commands edit exact clip positions, split, duplicate and undo without touching the source',()=>{
  const p=sample(),h=new History(p);
  h.change(q=>applyPlan(q,offlinePlan('Trim 1 to 4',q,'video-1')));
  assert.equal(h.project.clips[0].offset,1);assert.equal(h.project.clips[0].duration,3);
  h.change(q=>applyPlan(q,offlinePlan('Split at 2',q,'video-1')));
  assert.equal(h.project.clips.length,2);assert.equal(h.project.clips[1].offset,2);
  assert(h.undo());assert.equal(h.project.clips.length,1);assert(h.undo());assert.deepEqual(h.project,p);
  assert.equal(p.media[0].duration,10);
});
test('split operation references its new right side and respects track locks',()=>{
  const p=sample();applyPlan(p,[{type:'split',id:'video-1',time:2,ref:'right'},{type:'move',id:'right',time:3}]);
  assert.equal(p.clips[1].start,3);assert.equal(p.clips[1].offset,2);
  p.tracks.find(t=>t.id==='video').locked=true;assert.throws(()=>applyPlan(p,[{type:'pruneKeys',id:'video-1'}]),/locked/);
});
test('repair proposal fixes actual source overflow and stale animation keys',()=>{
  const p=sample(),c=p.clips[0];c.offset=7;c.keys.scale=[{t:4,v:2,ease:'linear'}];
  const media=new Set(['m']);const issues=verifyTimeline(p,media);assert(issues.some(i=>i.code==='source-out-of-range'));
  const plan=repairPlan(p,media,issues);assert.equal(plan.operations[0].type,'fitSource');
  applyPlan(p,plan.operations);assert(c.duration<=3.00001);assert.equal(c.keys.scale.length,0);assert.deepEqual(verifyTimeline(p,media),[]);
});
test('silence removal keeps source timings correct and does not move other tracks',()=>{
  const p=sample(),c=p.clips[0];p.clips.push(clip({id:'title',track:'titles',kind:'text',name:'title',text:'Title',start:4,duration:1}));
  applyPlan(p,silencePlan(c,[[1,2],[3,4]]));const clips=p.clips.filter(c=>c.kind==='video').sort((a,b)=>a.start-b.start);
  assert.deepEqual(clips.map(c=>[c.start,c.duration,c.offset]),[[0,1,0],[1,1,2],[2,1,4]]);assert.equal(p.clips.find(c=>c.id==='title').start,4);
});
test('captions are clipped to source offset and playback speed',()=>{
  const p=sample(),c=p.clips[0];Object.assign(c,{offset:2,rate:2,duration:2,start:8});
  const cues=transcriptCues([{start:1,end:3,text:'first'},{start:4,end:6,text:'second'},{start:8,end:9,text:'outside'}],10);
  assert.deepEqual(timelineCaptions(cues,c),[{type:'caption',start:8,duration:.5,text:'first'},{type:'caption',start:9,duration:1,text:'second'}]);
  c.reverse=true;assert.throws(()=>timelineCaptions(cues,c),/forward/);
});
test('multi-scene assembly respects measured scene boundaries and scan horizon',()=>{
  const p=sample();p.clips=[];const input={mediaId:'m',kind:'video',analysis:{cuts:[[2,.8],[4,.9],[6,.7]],scannedSeconds:8,moments:[[5,.9]]}};
  const plan=assemble(p,[input],null,'cinematic');assert.equal(plan.ops.length,4);
  for(const [i,op] of plan.ops.entries()){assert(op.in>=i*2);assert(op.in+op.duration<=(i+1)*2+.00001);}
  applyPlan(p,plan.ops);assert.equal(p.clips.length,4);assert.deepEqual(verifyTimeline(p,new Set(['m'])),[]);
});
test('image analysis with zero scanned seconds still assembles a still',()=>{
  const p=project();p.media=[{id:'still',kind:'image',name:'image.png',duration:3}];
  const {ops}=assemble(p,[{mediaId:'still',kind:'image',analysis:{scannedSeconds:0}}],null,'cinematic');
  assert.equal(ops.length,1);assert.equal(ops[0].in,0);assert(ops[0].duration>1);
});
test('grade migration is backward compatible and controls affect pixels predictably',()=>{
  const p=sample();delete p.clips[0].props.temperature;delete p.clips[0].props.gamma;validateProject(p);
  assert.equal(p.clips[0].props.temperature,0);assert.equal(p.clips[0].props.gamma,1);
  assert.deepEqual(gradePixel([.2,.4,.6],neutralGrade),[.2,.4,.6]);assert.equal(hasGrade(neutralGrade),false);
  const warm={...neutralGrade,temperature:.5};assert(hasGrade(warm));const pixel=gradePixel([.5,.5,.5],warm);assert(pixel[0]>.5&&pixel[2]<.5);
  applyPlan(p,offlinePlan('make it warm',p,'video-1'));assert.equal(value(p.clips[0],'temperature',0),.3);
});
test('synthesizer produces bounded PCM and analysis measures stereo signal',async()=>{
  const wav=designSound('whoosh',.5,16000);const buffer=Buffer.from(await wav.arrayBuffer());assert.equal(buffer.toString('ascii',0,4),'RIFF');assert.equal(buffer.length,16044);
  assert(buffer.subarray(44).some(x=>x!==0));const report=audioReport([new Float32Array([1,0,-1,0]),new Float32Array(4)],16000);assert.equal(report.peakDb,0);assert.equal(report.clippedFraction,.25);assert.equal(report.channels,2);
  const mono=monoResample([new Float32Array([1,1,.5,.5]),new Float32Array([-1,1,.5,.5])],32000);assert.deepEqual([...mono],[.5,.5]);
});
test('caption operation works in new empty projects; animation preset writes real keys',()=>{
  const p=project();applyPlan(p,offlinePlan('Title: Hello',p,null,2));assert.equal(p.clips[0].text,'Hello');
  const q=sample();applyPlan(q,offlinePlan('Animate zoom',q,'video-1'));assert.equal(q.clips[0].keys.scale.length,2);assert(value(q.clips[0],'scale',4)>value(q.clips[0],'scale',0));
});
test('media adapter checks origin, format and model configuration, returns real provider bytes and segments',async()=>{
  const listen=s=>new Promise(r=>s.listen(0,'127.0.0.1',()=>r(s.address().port)));
  let uploads=0,voicePayload;const wav=encodeWav([new Float32Array(1600).fill(.1)]);
  const mock=createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);const b=Buffer.concat(chunks);
    if(req.url==='/v1/audio/transcriptions'){uploads++;assert.match(req.headers['content-type'],/multipart\/form-data/);assert(b.includes(Buffer.from('RIFF')));res.setHeader('Content-Type','application/json');res.end(JSON.stringify({segments:[{start:0,end:.09,text:'Hi'},{start:1,end:0,text:'bad'}]}));}
    else if(req.url==='/v1/audio/speech'){voicePayload=JSON.parse(b);res.setHeader('Content-Type','audio/wav');res.end(Buffer.from(await wav.arrayBuffer()));}
    else{res.statusCode=404;res.end();}
  });
  const provider=await listen(mock),adapter=createPlanner({ORIVANE_AI_MODEL:'mock',ORIVANE_AI_MODEL_TRANSCRIPTION:'mock-stt',ORIVANE_AI_MODEL_SPEECH:'mock-tts',ORIVANE_AI_BASE_URL:`http://127.0.0.1:${provider}/v1/`,ORIVANE_APP_ORIGINS:'http://localhost:8000'});
  try{const port=await listen(adapter),post=(route,body,type,origin='http://localhost:8000')=>fetch(`http://127.0.0.1:${port}/${route}`,{method:'POST',body,headers:{'Content-Type':type,Origin:origin}});
    assert.equal((await post('transcribe',wav,'audio/wav','http://untrusted.test')).status,403);assert.equal(uploads,0);
    assert.equal((await post('transcribe','fake','audio/wav')).status,400);
    const result=await post('transcribe',wav,'audio/wav');assert.equal(result.status,200);assert.deepEqual((await result.json()).segments,[{start:0,end:.09,text:'Hi'}]);assert.equal(uploads,1);
    const voice=await post('speech',JSON.stringify({text:'Hello',voice:'alloy'}),'application/json');assert.equal(voice.status,200);assert.equal((await voice.arrayBuffer()).byteLength,wav.size);assert.equal(voicePayload.input,'Hello');assert.equal(voicePayload.model,'mock-tts');
  }finally{adapter.close();mock.close();}
});

test('KIO bridge accepts only bounded real PCM wav messages with request nonce',async()=>{
 const {validateKioAudio}=await import('../public/src/kio-bridge.js');
 const token='01234567-89ab-cdef-0123-456789abcdef';
 const bytes=new Uint8Array(48),v=new DataView(bytes.buffer);
 for(const [n,str] of [[0,'RIFF'],[8,'WAVE'],[12,'fmt '],[36,'data']])for(let i=0;i<str.length;i++)bytes[n+i]=str.charCodeAt(i);
 v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint16(34,16,true);v.setUint32(40,4,true);
 const data={type:'KIO_AUDIO',token,filename:'kio-heart.wav',blob:new Blob([bytes],{type:'audio/wav'})};
 assert.equal((await validateKioAudio(data,token)).name,'kio-heart.wav');
 await assert.rejects(validateKioAudio({...data,token:'wrong'},token));
 await assert.rejects(validateKioAudio({...data,filename:'other.exe'},token));
 await assert.rejects(validateKioAudio({...data,blob:new Blob([new Uint8Array(48)],{type:'audio/wav'})},token));
});
