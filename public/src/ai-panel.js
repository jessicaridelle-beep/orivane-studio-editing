import { assemble } from './analysis.js';
import { applyPlan, validateOperations, verifyTimeline } from './ai-tools.js';
import { workspaceContext } from './ai-context.js';
import { mainOrigin, planWithProvider, safeEndpoint } from './ai-provider.js';
import { identify, inspect } from './preview.js';
import { offlinePlan } from './planner.js';
import { blobFor, getBlob, openPackage } from './storage.js';
import { btn, el, select } from './inspector.js';
import { clamp, id } from './model.js';
import { parseSubtitles } from './subtitles.js';

const supported='.mp4,.mov,.webm,.m4v,.mkv,.png,.jpg,.jpeg,.webp,.gif,.wav,.mp3,.ogg,.m4a,.flac,.srt,.vtt,.json,.orivane,.txt,video/*,image/*,audio/*';
const formats={assistant:'Assistant',automatic:'Automatic Editor',director:'Director',repair:'Repair'};
const small=value=>el('small',{textContent:value});
const line=(...children)=>el('div',{className:'flex wrap'},...children);
const fmt=t=>Number(t).toFixed(2)+' s';
const scrub=s=>s.replace(/https?:\/\/[^\s]+/gi,'[link]');

export function createAiPanel(api){
  const sessions=new Map();
  let openSession=null, root, updates;
  const state=()=>{
    const project=api.project().id;
    if(!sessions.has(project))sessions.set(project,{attachments:[],chat:[],workflow:'assistant',provider:'local',mode:'fast',prompt:'',endpoint:'',evidence:false,stage:'',current:null,preview:false,consent:false});
    return sessions.get(project);
  };
  function render(target){
    root=target;
    const s=state();openSession=s;
    function refresh(){if(root?.isConnected&&openSession===s&&state()===s&&api.isOpen())render(root);}
    updates=refresh;
    root.replaceChildren();
    const settings=el('details',{open:s.settings},el('summary',{textContent:'Provider and privacy'}));
    settings.ontoggle=()=>s.settings=settings.open;
    const workflow=select(Object.entries(formats),s.workflow,v=>{s.workflow=v;refresh();},'Editing mode');
    const provider=select([['local','Local analysis & presets'],['nexus','ORIVANE account provider'],['compatible','Compatible model endpoint']],s.provider,v=>{s.provider=v;s.settings=true;s.consent=false;refresh();},'AI provider');
    const modes=select([['fast','Fast'],['thinking','Thinking'],['pro','Pro']],s.mode,v=>{s.mode=v;s.settings=true;s.consent=false;refresh();},'Model mode');
    modes.disabled=s.provider==='local'||!!s.current;workflow.disabled=provider.disabled=!!s.current;
    const endpoint=el('input',{type:'url',value:s.endpoint,placeholder:'https://example.net/plan',ariaLabel:'Compatible planner endpoint',oninput:e=>{s.endpoint=e.target.value;s.consent=false;}});
    const descriptor=s.provider==='nexus'?'ORIVANE receives your prompt and editing measurements. This provider uses text only.':s.provider==='compatible'?'Use your separately hosted model adapter. Frame evidence requires a vision-enabled adapter.':'Media analysis and automatic assembly run on this device.';
    endpoint.disabled=!!s.current;
    settings.append(provider,modes,...(s.provider==='compatible'?[endpoint,el('label',{},el('input',{type:'checkbox',checked:s.evidence,onchange:e=>{s.evidence=e.target.checked;s.settings=true;s.consent=false;refresh();}}),' Include sampled JPEGs')]:[]),small(descriptor));
    const consent=el('input',{type:'checkbox',checked:s.consent,onchange:e=>s.consent=e.target.checked,ariaLabel:'Approve this model request'});
    const consentLabel=el('label',{className:'ai-consent'},consent,s.provider==='compatible'&&s.evidence?
      'Approve sending this request, local measurements and up to four sampled images to the configured endpoint.':
      'Approve sending this request and local measurements to the selected provider.');
    if(s.provider!=='local')settings.append(consentLabel);
    root.append(workflow,settings,small('Playhead '+fmt(api.time())+' · '+(api.selected()?'clip selected':'whole timeline')));
    const picker=el('input',{type:'file',multiple:true,accept:supported,hidden:true});
    picker.onchange=()=>{const files=[...picker.files];picker.value='';void attach(files,s);};
    const library=select([['','Choose project media'],...api.project().media.filter(m=>m.kind!=='font').map(m=>[m.id,m.name])],'',v=>{
      if(v)void addLibrary(s,v);},'Attach project media');
    const drop=el('div',{className:'ai-drop'},line(btn('Attach files',()=>picker.click()),picker,library));
    drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
    drop.ondragleave=()=>drop.classList.remove('over');
    drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');void attach([...e.dataTransfer.files],s);};
    root.append(drop);
    const files=el('div',{className:'ai-files'});
    for(const a of s.attachments){
      const inFocus=!!s.focus&&s.focus===a.id;
      const title=btn(a.name,()=>{s.focus=inFocus?null:a.id;refresh();},'Focus '+a.name);
      title.setAttribute('aria-pressed',String(inFocus));title.className='ai-file-name';
      const role=el('label',{},el('input',{type:'checkbox',checked:!!a.reference,onchange:e=>{a.reference=e.target.checked;s.consent=false;}}),'Reference');
      const remove=btn('×',()=>{s.attachments=s.attachments.filter(f=>f!==a);release(a);if(inFocus)s.focus=null;s.consent=false;refresh();},'Remove '+a.name);
      remove.disabled=!!s.current;
      const card=el('div',{className:'ai-file'},line(title,remove),line(small(a.kind.toUpperCase()),role));
      if(a.thumb)card.prepend(el('img',{src:a.thumb,alt:'',className:'ai-thumb'}));
      if(['video','audio','image'].includes(a.kind)){
        const open=btn('Preview attachment',()=>{
          const dialog=el('dialog'), url=URL.createObjectURL(a.blob), close=btn('Close',()=>dialog.close());
          const media=a.kind==='image'?el('img',{src:url,alt:a.name}):el(a.kind,{src:url,controls:true,playsInline:true,preload:'metadata'});
          dialog.append(el('header',{},el('h2',{textContent:a.name}),close),el('div',{className:'dialog-body'},media));
          document.body.append(dialog);dialog.addEventListener('close',()=>{URL.revokeObjectURL(url);dialog.remove();},{once:true});dialog.showModal();
        });
        card.append(open);
      }
      if(a.analysis){
        const {cuts,frames,audio,scannedSeconds}=a.analysis;
        const details=el('details',{},el('summary',{textContent:'Analysis · '+fmt(scannedSeconds)}));
        details.append(small(frames+' frames · '+cuts.length+' candidate cuts · '+(audio?.beats.length??0)+' beat onsets'),
          small('Cuts: '+(cuts.slice(0,8).map(([t])=>fmt(t)).join(', ')||'none above threshold')),
          small('Motion: '+(a.analysis.moments.slice(0,6).map(([t])=>fmt(t)).join(', ')||'low')),
          small('Silence: '+(audio?.silent.slice(0,5).map(([a,b])=>fmt(a)+'–'+fmt(b)).join(', ')||'none detected')));
        card.append(details);
      }
      files.append(card);
    }
    if(s.attachments.length)root.append(files);
    const transcript=el('div',{className:'ai-chat',role:'log',ariaLabel:'Project chat'});
    for(const message of s.chat.slice(-14))transcript.append(el('div',{className:'ai-message '+message.role},small(message.role==='user'?'You':message.label??'ORIVANE'),el('p',{textContent:message.content})));
    if(s.chat.length)root.append(transcript);
    const prompt=el('textarea',{placeholder:'Describe an edit or ask about a clip…',rows:3,maxLength:1300,value:s.prompt,ariaLabel:'Editing request',oninput:e=>{s.prompt=e.target.value;}});
    const send=btn('Send',()=>void submit(s,false)), analyze=btn('Analyze locally',()=>void analyzeOnly(s)), retry=btn('Retry',()=>void submit(s,true));
    const cancel=btn('Cancel',()=>s.current?.abort()); const undo=btn('Undo last edit',()=>api.undo());
    send.disabled=analyze.disabled=retry.disabled=!!s.current;cancel.disabled=!s.current;
    retry.hidden=!s.failed;
    consentLabel.hidden=s.provider==='local';
    root.append(prompt,line(send,analyze,cancel,retry),el('output',{className:'ai-stage',textContent:s.stage,ariaLive:'polite'}));
    if(s.proposal){
      const preview=btn(s.preview?'Before':'Preview after',()=>{
        try{s.preview=!s.preview;api.preview(s.preview?review(s).draft:null);refresh();}catch(e){issue(s,e);}
      });
      const replace=btn('Reject',()=>{clearProposal(s);refresh();});
      const approve=btn('Approve edits',()=>void approvePlan(s));
      const proposal=el('section',{className:'ai-proposal'},el('h3',{textContent:'Review proposed edit'}),small(s.proposal.summary));
      if(s.proposal.issues?.length)proposal.append(small(s.proposal.issues.map(w=>w.code).join(' · ')));
      const json=el('details',{},el('summary',{textContent:'Edit operations'}),el('textarea',{rows:10,className:'full',ariaLabel:'Review editing operations',value:s.proposal.text,oninput:e=>s.proposal.text=e.target.value}));
      proposal.append(json,line(preview,approve,replace));root.append(proposal);
    }
    const memory=el('details',{},el('summary',{textContent:'Project preferences'}));
    const preference=el('textarea',{value:api.project().aiMemory??'',rows:3,maxLength:500,ariaLabel:'Project preferences'});
    memory.append(preference,line(btn('Save preferences',()=>{api.memory(preference.value.slice(0,500));}),btn('Clear',()=>api.memory(undefined))),small('Saved only in this project. Included in remote requests only after approval.'));
    const clear=btn('Clear chat & attachments',()=>{
      if(s.current)return;
      clearProposal(s);for(const a of s.attachments)release(a);
      s.attachments=[];s.chat=[];s.focus=null;s.consent=false;s.stage='';s.prompt='';refresh();
    });
    clear.disabled=!!s.current;
    root.append(line(undo,clear),memory);
  }

  function issue(s,e){s.failed=e.name!=='AbortError';s.stage=e.name==='AbortError'?'Canceled':e.message;api.event(e.name==='AbortError'?'canceled':'failed');updates?.();}
  function release(a){if(a.localThumb)URL.revokeObjectURL(a.thumb);}
  function clearProposal(s){s.proposal=null;s.preview=false;if(state()===s)api.preview(null);}
  function safeText(value){return scrub(value.slice(0,1600));}
  async function addLibrary(s,mid){
    try{
      if(s.attachments.length>=8)throw new Error('Attach up to eight files per project chat.');
      if(s.attachments.some(a=>a.mediaId===mid))return;
      const m=api.project().media.find(m=>m.id===mid), blob=await blobFor(m);
      if(!blob)throw new Error('Relink '+m.name+' first.');
      if(state()!==s)return;
      s.attachments.push({id:id(),mediaId:m.id,blob,kind:m.kind,name:m.name,duration:m.duration,thumb:api.thumb(m)});
      s.consent=false;updates?.();
    }catch(e){issue(s,e);}
  }
  async function attach(files,s){
    if(s.current){issue(s,new Error('Wait for analysis or cancel before adding files.'));return;}
    const task=new AbortController();s.current=task;
    try{
      for(const [i,file] of files.slice(0,8-s.attachments.length).entries()){
        task.signal.throwIfAborted();
        if(file.size>480_000_000)throw new Error('Attachment exceeds 480 MB.');
        s.stage='Preparing attachment '+(i+1)+' of '+Math.min(files.length,8);updates?.();
        const a={id:id(),blob:file,name:file.name,duration:0};
        if(/\.(srt|vtt|txt)$/i.test(file.name)){
          a.kind='text';a.notes=safeText(await file.slice(0,64000).text());a.cues=parseSubtitles(await file.slice(0,64000).text()).slice(0,50);
        }else if(/\.(orivane|json)$/i.test(file.name)){
          a.kind='project';const {project}=await openPackage(file);
          a.notes=JSON.stringify({ratio:project.ratio,fps:project.fps,clips:project.clips.slice(0,30).map(({kind,start,duration,transition,effects})=>({kind,start,duration,transition,effects}))});
          a.reference=true;
        }else{
          a.kind=identify(file);
          if(a.kind==='font')throw new Error('Import fonts through Media.');
          const meta=await inspect(file,a);
          Object.assign(a,{duration:meta.duration,thumb:meta.thumb});
        }
        task.signal.throwIfAborted();if(state()!==s)return;
        s.attachments.push(a);s.consent=false;updates?.();
      }
      s.stage=s.attachments.length+' local attachments · ready';
    }catch(e){issue(s,e);}
    finally{s.current=null;updates?.();}
  }
  function picked(s){return s.focus?s.attachments.filter(a=>a.id===s.focus):[...s.attachments];}

  function scan(a,signal,progress){
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const worker=new Worker(new URL('./export-worker.js',import.meta.url),{type:'module'});
      const finish=(error,result)=>{signal.removeEventListener('abort',cancel);clearTimeout(timeout);worker.terminate();error?reject(error):resolve(result);};
      const cancel=()=>finish(signal.reason);
      const timeout=setTimeout(()=>finish(new Error('Local media analysis timed out. Try a shorter clip.')),65_000);
      signal.addEventListener('abort',cancel,{once:true});
      worker.onerror=()=>finish(new Error('Media analysis worker failed.'));
      worker.onmessage=({data})=>{
        if(data.type==='scan-progress')progress(data.stage+(data.total>1?' · '+data.done+'/'+data.total:''));
        if(data.type==='error')finish(new Error(data.message));
        if(data.type==='scan-result')finish(null,data);
      };
      worker.postMessage({type:'scan',id:a.id,blob:a.blob,kind:a.kind,duration:a.duration});
    });
  }
  async function analyze(s,files){
    const sequence=files.filter(a=>['image','video','audio'].includes(a.kind)&&!a.analysis);
    for(const [i,a] of sequence.entries()){
      const signal=s.current.signal;signal.throwIfAborted();
      const progress=message=>{s.stage=message+' · attachment '+(i+1)+'/'+sequence.length;updates?.();};
      progress('Decoding');
      const result=await scan(a,signal,progress);
      a.analysis=result.analysis;a.evidence=result.evidence;
      if(!a.thumb&&a.evidence[0]){a.thumb=URL.createObjectURL(a.evidence[0].blob);a.localThumb=true;}
      api.event('analysis_complete');
    }
  }
  async function analyzeOnly(s){
    if(s.current)return;
    const files=picked(s);
    if(!files.length){issue(s,new Error('Attach media to analyze.'));return;}
    s.current=new AbortController();s.stage='Preparing local analysis';updates?.();
    try{await analyze(s,files);s.stage='Local analysis completed';}
    catch(e){issue(s,e);}finally{s.current=null;updates?.();}
  }

  async function ensureMedia(s,files){
    const imported=files.filter(a=>!a.reference&&['video','audio','image'].includes(a.kind)&&!api.project().media.some(m=>m.id===a.mediaId));
    for(const a of imported){
      s.current.signal.throwIfAborted();
      if(state()!==s)throw new DOMException('Project changed','AbortError');
      a.mediaId=await api.importAttachment(a,s.current.signal);
    }
  }
  async function availableMedia(p){
    const found=new Set();
    for(const m of p.media)if(m.demo||await getBlob(m.id))found.add(m.id);
    return found;
  }
  async function toImages(files){
    const images=[];
    const usable=files.filter(a=>a.evidence?.length);
    const chosen=usable.flatMap(a=>a.evidence.slice(0,1).map(f=>[a,f]));
    for(let i=1;i<4;i++)for(const a of usable)if(a.evidence[i])chosen.push([a,a.evidence[i]]);
    for(const [a,f] of chosen.slice(0,4)){
      const buffer=new Uint8Array(await f.blob.arrayBuffer());
      let bytes='';for(const n of buffer)bytes+=String.fromCharCode(n);
      images.push({attachment:a.id,time:f.time,data:'data:image/jpeg;base64,'+btoa(bytes)});
    }
    return images;
  }
  function review(s){
    if(!s.proposal||s.proposal.base!==api.project())throw Error('The timeline changed after planning. Retry on the latest edit.');
    const draft=structuredClone(s.proposal.base), oldCount=draft.clips.length;
    const ops=validateOperations(JSON.parse(s.proposal.text));
    const artifacts=applyPlan(draft,ops);
    if(s.proposal.decorations&&s.proposal.original===s.proposal.text){
      const added=draft.clips.slice(oldCount);
      for(const [i,d] of s.proposal.decorations.entries()){
        const c=added[i];if(!c)continue;
        if(c.kind==='video')c.muted=!!s.proposal.music;
        const id=c.id;
        const operations=[
          {type:'keyframe',id,key:'scale',time:0,value:1.04,ease:'linear'},
          {type:'keyframe',id,key:'scale',time:Math.min(d.span,c.duration),value:1.13,ease:'bezier',handles:[.36,.1,.25,1]},
          {type:'transition',id,effect:i?'flash':'fade',duration:i?.21:.35},
          {type:'property',id,key:'contrast',value:1.18},
          {type:'property',id,key:'saturation',value:d.purple?1.18:.82},
          {type:'property',id,key:'hue',value:d.purple?19:-5},
          {type:'stack',id,effects:[{name:'vignette',amount:.58},...(d.purple?[{name:'glow',amount:.35}]:[])]},
        ];
        if(d.motion&&c.kind==='video')operations.push({type:'velocity',id,points:[{time:0,value:1.1,ease:'linear'},{time:Math.min(.24,c.duration*.3),value:.72,ease:'in-out'},{time:c.duration,value:1.1,ease:'in-out'}]});
        applyPlan(draft,operations);
      }
      if(s.proposal.beats)draft.beats=[...new Set([...draft.beats,...s.proposal.beats])].sort((a,b)=>a-b).slice(0,4000);
    }
    const issues=verifyTimeline(draft,s.proposal.available);
    return {draft,issues,ops,artifacts};
  }
  async function approvePlan(s){
    try{
      const {draft,issues,ops,artifacts}=review(s);
      if(issues.some(i=>i.severity==='error'))throw Error('Resolve blocking timeline checks before approval.');
      api.commit(draft,artifacts);
      api.event('plan_applied');clearProposal(s);s.stage=ops.length+' reviewed operations applied';updates?.();
    }catch(e){issue(s,e);}
  }

  async function submit(s,retry){
    if(s.current)return;
    const typed=s.prompt.trim();
    if(!typed&&s.workflow!=='repair'){issue(s,new Error('Enter an editing request.'));return;}
    const files=picked(s);
    let provider=s.provider, images=[];
    if(provider!=='local'&&!s.consent){s.settings=true;issue(s,new Error('Approve this model request under Provider and privacy, then send again.'));return;}
    s.consent=false;clearProposal(s);
    s.current=new AbortController();s.failed=false;s.stage='Preparing request';updates?.();
    const signal=s.current.signal, endpoint=s.endpoint, requestedMode=s.mode, useEvidence=s.evidence, workflow=s.workflow, before=s.chat.filter(c=>c.remote).map(({role,content})=>({role,content}));
    if(!retry)s.chat.push({role:'user',content:typed||'Check my project',remote:provider!=='local'});
    try{
      if(provider==='compatible')safeEndpoint(endpoint);
      await analyze(s,files);
      const shouldImport=workflow==='automatic'||workflow==='director';
      if(shouldImport)await ensureMedia(s,files);
      if(state()!==s)throw new DOMException('Project changed','AbortError');
      const base=api.project(), available=await availableMedia(base), diagnostics=verifyTimeline(base,available);
      let ops, message, result;
      if(provider!=='local'){
        const context=workspaceContext(base,api.selected(),api.time(),files,workflow,base.aiMemory,diagnostics.slice(0,15),api.exportSettings());
        if(provider==='compatible'&&useEvidence){
          images=await toImages(files);
          if(/preview|black frame|this part/i.test(typed)&&images.length<4){
            const frame=await api.capture();
            if(frame)images.push(...await toImages([{id:'editor-preview',evidence:[{time:api.time(),blob:frame}]}]).then(x=>x.slice(0,1)));
          }
        }
        s.stage=images.length?'Waiting for vision-capable endpoint · '+images.length+' JPEGs':'Waiting for '+(provider==='nexus'?'ORIVANE '+s.mode:'configured model');updates?.();
        const answer=await planWithProvider({provider,endpoint,mode:requestedMode,prompt:typed||'Diagnose this timeline and propose reversible corrections',context,history:before,images,signal});
        ops=answer.operations;message=answer.reply;
        s.chat.push({role:'assistant',label:answer.model?'Model · '+answer.model:'Configured model',content:message||'A structured edit is ready for review.',remote:true});
      }else if(shouldImport){
        result=assemble(base,files,files.find(a=>a.reference&&a.analysis)?.analysis,typed);
        ops=result.ops;
        message='Local automatic assembly used decoded motion samples and '+result.beats.length+' detected beat markers.';
      }else if(s.workflow==='repair'){
        message=diagnostics.length?diagnostics.map(d=>d.code+' · '+d.severity).join('\n'):'Timeline structure passed local checks.';
        ops=[];
      }else if(files.length&&/analy|what|scene|when|where|why|quality|motion|beat/i.test(typed)){
        const relevant=files.filter(a=>a.analysis);
        if(!relevant.length)throw Error('No decoded audio or visual evidence for this attachment.');
        message=relevant.map(a=>a.name+' · '+a.analysis.frames+' frames · scene candidates '+(a.analysis.cuts.map(([t])=>fmt(t)).join(', ')||'none')+' · '+(a.analysis.audio?.beats.length??0)+' beat onsets').join('\n');
        ops=[];
      }else if(/subtitle|caption/i.test(typed)&&files.some(a=>a.cues?.length)){
        ops=files.flatMap(a=>(a.cues??[]).map(c=>({type:'caption',...c})));
        message='Parsed timestamped caption cues from the attachment.';
      }else{
        ops=offlinePlan(typed,base,api.selected());
        message='A local editing preset is ready for review.';
      }
      signal.throwIfAborted();
      if(api.project()!==base)throw Error('The timeline changed during planning. Retry against the updated project.');
      if(provider==='local')s.chat.push({role:'assistant',label:'Local tools',content:message,remote:false});
      if(ops.length){
        const text=JSON.stringify(validateOperations(ops),null,2);
        s.proposal={base,available,text,original:text,decorations:result?.decorations,beats:result?.beats,music:result?.ops.some(o=>o.track&&base.tracks.find(t=>t.id===o.track)?.type==='audio'),
          summary:ops.length+' proposed operations'+(result?.decorations?' plus clip effects, keyframes and grading':'')};
        try{s.proposal.issues=review(s).issues;}catch(error){s.proposal=null;throw error;}
      }
      s.stage=ops.length?'Plan validated · review before applying':'Analysis complete';
      s.chat=s.chat.slice(-30);
      api.event('plan_checked');
    }catch(e){issue(s,e);}
    finally{s.current=null;updates?.();}
  }
  return {render,resetPreview:()=>{const s=state();if(s.preview){s.preview=false;api.preview(null);}}};
}
