import test from 'node:test';
import assert from 'node:assert/strict';
import { assemble, audioWindows, frameDelta, pictureStats, summarizeFrames } from '../public/src/analysis.js';
import { applyPlan, validateOperations, verifyTimeline } from '../public/src/ai-tools.js';
import { clip, project, sourceTime, value } from '../public/src/model.js';
import { normalizeReply } from '../public/src/ai-provider.js';
import { workspaceContext } from '../public/src/ai-context.js';

test('decoded pixels distinguish a hard cut, sustained darkness and moving evidence',()=>{
  const w=30,h=20;
  const frame=(color,shift)=>pictureStats(Uint8Array.from({length:w*h*4},(_,i)=>
    i%4===3?255:Math.floor(i/4)%w>shift?color[i%4]:10),w,h);
  const a=frame([30,120,190],10), b=frame([210,180,90],4), dark=frame([0,0,0],4);
  const delta=frameDelta(a,b,w,h);
  assert(delta.cut>.23);assert(delta.motion>.1);
  const files=summarizeFrames([{t:1,...a,cut:0,motion:0},{t:2.1,...b,...delta},{t:3,...dark,cut:.3,motion:.3},{t:4,...dark,cut:0,motion:0}]);
  assert.equal(files.cuts[0][0],2.1);assert.deepEqual(files.black,[[3,4]]);assert.equal(files.frames,4);
});
test('PCM reports sustained silence and a transient with timestamps',()=>{
  const pcm=new Float32Array(4000);
  for(let i=1000;i<3200;i++)pcm[i]=.34*Math.sin(i*.22);
  const {silent,peaks}=audioWindows(pcm,1000,7);
  assert(silent.some(([a,b])=>a===7&&b>=7.95));
  assert(peaks[0][0]>=8&&peaks[0][0]<=8.05);
});
test('automatic assembly uses measured motion and schedules the next cut on a beat',()=>{
  const p=project();p.media=[{id:'one',kind:'video',name:'One',duration:8},{id:'two',kind:'video',name:'Two',duration:8},{id:'song',kind:'audio',name:'Song',duration:20}];
  const inputs=[{mediaId:'one',kind:'video',analysis:{moments:[[4.5,.9]]}},{mediaId:'two',kind:'video',analysis:{moments:[[2,.8]]}},
    {mediaId:'song',kind:'audio',duration:20,analysis:{audio:{beats:[.48,1.01,2.4,4.84]}}}];
  const result=assemble(p,inputs,{rhythm:2.45},'cinematic purple velocity');
  assert.equal(result.ops[1].start,2.4);
  assert(result.ops[0].in>2.5);
  applyPlan(p,result.ops);
  assert.equal(p.clips.length,3);assert.deepEqual(verifyTimeline(p,new Set(['one','two','song'])),[]);
});
test('structured plans validate keyframes, speed, effects, masks and destructive targets',()=>{
  const p=project();p.media=[{id:'m',kind:'video',name:'Test',duration:12}];p.clips=[clip({id:'c',track:'video',kind:'video',media:'m',name:'Test',duration:3})];
  applyPlan(p,[{type:'keyframe',id:'c',key:'scale',time:1,value:1.13,ease:'bezier',handles:[.25,.1,.25,1]},
    {type:'velocity',id:'c',points:[{time:0,value:1,ease:'linear'},{time:3,value:2,ease:'in-out'}]},
    {type:'stack',id:'c',preset:'Violet',effects:[{name:'glow',amount:.4},{name:'rgb',amount:.3}]},{type:'compose',id:'c',mask:'circle'}]);
  assert.equal(value(p.clips[0],'scale',1),1.13);
  assert(Math.abs(sourceTime(p.clips[0],3)-4.5)<.01);assert.equal(p.clips[0].mask,'circle');
  assert.throws(()=>validateOperations([{type:'effect',id:'c',effect:'eval',amount:1}]),/invalid/);
  assert.throws(()=>validateOperations([{type:'insert',id:'https://remote.test'}]),/invalid/);
  p.tracks[1].locked=true;assert.throws(()=>applyPlan(p,[{type:'remove',id:'c'}]),/locked/);
  assert.throws(()=>normalizeReply('A pretend success.'),/structured/);
  assert.deepEqual(normalizeReply({reply:'Measured evidence',operations:[]}).operations,[]);
});
test('workspace context keeps filenames, blobs and frame bytes local',()=>{
  const p=project();p.media=[{id:'asset',name:'private.webm',kind:'video',duration:5}];
  const s=workspaceContext(p,null,1,[{id:'a',kind:'video',name:'private.webm',blob:'private bytes',evidence:['private JPEG'],analysis:{cuts:[[2,.7]],frames:6}}],'assistant','',[],{});
  const data=JSON.stringify(s);assert(!data.includes('private'));assert(data.includes('[2,0.7]'));
});

test('a provider can create a track, insert a shot and animate it in one validated proposal',()=>{
  const p=project();p.media=[{id:'m',kind:'video',name:'Test',duration:12}];
  applyPlan(p,[
    {type:'track',ref:'upper',kind:'visual',name:'Hero'},
    {type:'insert',id:'m',ref:'shot',track:'upper',start:0,duration:3},
    {type:'keyframe',id:'shot',key:'scale',time:1,value:1.13,ease:'linear'},
    {type:'effect',id:'shot',effect:'glow',amount:.4},
  ]);
  assert.equal(p.clips[0].track,p.tracks.at(-1).id);
  assert.equal(p.clips[0].keys.scale[0].v,1.13);
  assert.equal(p.clips[0].effects[0].name,'glow');
});
