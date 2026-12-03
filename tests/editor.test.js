import assert from 'node:assert/strict';
import test from 'node:test';
import { clip, project, split, sourceTime, putKey, History, value, easing, validateProject, snap, trim } from '../public/src/model.js';
import { active, opacityAt } from '../public/src/model.js';
import { analyzeAudio, mixBlock, sampleRate } from '../public/src/audio.js';
import { offlinePlan, applyPlan, validateOperations } from '../public/src/planner.js';
import { parseSubtitles, formatSubtitles } from '../public/src/subtitles.js';

function sample(){
  const p=project('Sample');
  p.media.push({id:'asset',name:'sample.webm',kind:'video',duration:20},{id:'sound',name:'sound.wav',kind:'audio',duration:20});
  p.clips.push(clip({id:'part',track:'video',media:'asset',kind:'video',name:'Part one',start:2,duration:7,offset:1.5,rate:1.25}));
  return p;
}
test('split and trim preserve media offset and leave source data untouched',()=>{
  const p=sample(), a=p.clips[0], cut=4.5;
  const right=split(p,a.id,cut);
  assert.notEqual(right,a.id);
  assert.equal(p.clips[0].duration,2.5);
  assert.equal(p.clips[1].offset,sourceTime(a,cut));
  assert.equal(sourceTime(a,6.17),sourceTime(p.clips[1],6.17));
  assert.equal(trim(a,1,2).offset,sourceTime(a,3));
  assert.equal(p.media[0].duration,20);
  p.tracks[1].locked=true;
  assert.throws(()=>split(p,right,8),/unlocked/);
});
test('reverse, freeze and speed curves map preview and export to consistent source time',()=>{
  const p=sample(), a=p.clips[0];
  a.rate=1;a.envelope={origin:0,base:0,keys:[{t:0,v:1,ease:'linear'},{t:4,v:3,ease:'linear'}]};
  assert.equal(sourceTime(a,4),4.5);
  const c=trim(a,2,5);
  assert(Math.abs(sourceTime(c,5.1)-sourceTime(a,5.1))<.0001);
  a.reverse=true;a.offset=15;
  assert.equal(sourceTime(a,4),12);
  a.freeze=true;
  assert.equal(sourceTime(a,9),15);
});
test('interpolation and transition timing cover holds, linear, eased and Bezier',()=>{
  const p=sample(), c=p.clips[0];
  putKey(c,'scale',0,1);putKey(c,'scale',2,3,'in');
  assert.equal(value(c,'scale',1),1.5);
  assert(Math.abs(easing(.5,'bezier',[.1,.1,.9,.9])-.5)<.00001);
  assert.equal(value(c,'scale',2.8),3);
  c.transition='fade';c.transitionTime=1;
  assert.deepEqual(opacityAt(c,.5),[.5,1]);
  p.tracks[1].hidden=true;
  assert.equal(active(p,4).length,0);
});
test('audio mixer preserves the timeline start and gain envelope at sample resolution',()=>{
  const p=sample(), signal=new Float32Array(sampleRate*4).fill(.5);
  p.clips=[clip({id:'audio-clip',name:'Track',track:'audio',media:'sound',kind:'audio',start:1,duration:2,fadeIn:1})];
  const audio=new Map([['sound',{channels:[signal],rate:sampleRate,peak:.5,start:0}]]);
  assert.equal(mixBlock(p,audio,sampleRate-1,2)[0],0);
  assert(Math.abs(mixBlock(p,audio,Math.round(1.5*sampleRate),1)[0]-.25)<.00001);
  assert.equal(mixBlock(p,audio,2*sampleRate,1)[1],.5);
  p.tracks[2].muted=true;assert.equal(mixBlock(p,audio,2*sampleRate,1)[1],0);
});
test('waveform and transient markers come from PCM samples',()=>{
  const pcm=new Float32Array(48000);
  for(const start of [4800,24000,40000])for(let i=start;i<start+1300;i++)pcm[i]=Math.sin(i*.3)*.95;
  const {peaks,beats}=analyzeAudio(pcm,48000);
  assert.equal(peaks.length,240);
  assert(beats.length>=2);
});
test('project snapshots restore exactly and reject unsafe shapes and nonfinite values',()=>{
  const p=sample(), history=new History(p);
  history.change(q=>q.clips[0].name='Edit');
  assert.equal(history.project.clips[0].name,'Edit');
  assert(history.undo());assert.deepEqual(validateProject(JSON.parse(JSON.stringify(history.project))),p);
  assert(history.redo());assert.equal(history.project.clips[0].name,'Edit');
  history.project.clips[0].rate=Infinity;
  assert.throws(()=>validateProject(history.project),/Invalid clip/);
});
test('approved edit plans modify the actual timeline and reject arbitrary operations',()=>{
  const p=sample(),plan=offlinePlan('Make it cinematic',p,'part');
  applyPlan(p,plan);
  assert.equal(p.clips[0].transition,'fade');
  assert.equal(p.clips[0].props.contrast,1.22);
  assert.throws(()=>validateOperations([{type:'code',id:'part',value:'execute'}]),/invalid/i);
  assert.throws(()=>validateOperations([{type:'effect',id:'part',effect:'matrix',amount:3}]),/invalid/i);
  p.beats=[.5,1];
  assert.equal(snap(.51,p,100),.5);
});
test('subtitle timings round trip into editable text clips',()=>{
  const input='1\n00:00:02,250 --> 00:00:03,750\nHello world\n\n2\n00:00:04,000 --> 00:00:06,000\nNight\n';
  const lines=parseSubtitles(input);
  const clips=lines.map(c=>({...c,kind:'text'}));
  assert.equal(lines.length,2);
  assert.equal(lines[0].duration,1.5);
  assert.deepEqual(parseSubtitles(formatSubtitles(clips)),lines);
});

test('model endpoint forwards only timing metadata and validates the returned plan',async()=>{
  const {createServer}=await import('node:http');
  const {createPlanner}=await import('../server/ai.mjs');
  const listen=server=>new Promise(resolve=>server.listen(0,'127.0.0.1',()=>resolve(server.address().port)));
  let upstream;
  const mock=createServer(async(req,res)=>{
    let body='';for await(const chunk of req)body+=chunk;
    upstream=JSON.parse(JSON.parse(body).messages[1].content);
    res.setHeader('content-type','application/json');
    res.end(JSON.stringify({choices:[{message:{content:JSON.stringify({operations:[{type:'effect',id:'part',effect:'matrix',amount:1}]})}}]}));
  });
  const provider=await listen(mock);
  const local=createPlanner({ORIVANE_AI_MODEL:'test',ORIVANE_AI_BASE_URL:'http://127.0.0.1:'+provider+'/v1',ORIVANE_APP_ORIGINS:'http://localhost:8000'});
  try{
    const port=await listen(local),context={prompt:'Green code rain',selection:'part',timeline:[{id:'part',start:2,duration:7,kind:'video',filename:'private.mp4'}],beats:[]};
    const request=origin=>fetch('http://127.0.0.1:'+port+'/plan',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(context)});
    assert.equal((await request('http://example.test')).status,403);
    const result=await request('http://localhost:8000');
    assert.equal(result.status,200);
    assert.equal((await result.json()).operations[0].effect,'matrix');
    assert.equal(upstream.timeline[0].filename,undefined);
  }finally{local.close();mock.close();}
});
