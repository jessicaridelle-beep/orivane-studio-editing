import { isAppendOnly, isAssembly, reuseTurn, wantsMusic } from './ai-request.js';
import { assemble } from './analysis.js';
import { applyPlan, validateOperations, verifyTimeline } from './ai-tools.js';
import { workspaceContext } from './ai-context.js';
import { mediaRequest, planWithProvider, safeEndpoint } from './ai-provider.js';
import { identify, inspect } from './preview.js';
import { offlinePlan } from './planner.js';
import { blobFor, getBlob, openPackage } from './storage.js';
import { btn, el, select } from './inspector.js';
import { id } from './model.js';
import { repairPlan, silencePlan, timelineCaptions, transcriptCues } from './studio-v2.js';
import { designSound, soundPresets } from './media-tools.js';
import { parseSubtitles } from './subtitles.js';

const supported='.mp4,.mov,.webm,.m4v,.mkv,.png,.jpg,.jpeg,.webp,.gif,.wav,.mp3,.ogg,.m4a,.flac,.srt,.vtt,.json,.orivane,.txt,video/*,image/*,audio/*';
const formats={assistant:'Assistant',automatic:'Automatic Editor',director:'Director',repair:'Repair assistant',captions:'Automatic captions',voiceover:'AI voiceover',sound:'Sound designer'};
const small=value=>el('small',{textContent:value});
const line=(...children)=>el('div',{className:'flex wrap'},...children);
const fmt=t=>Number(t).toFixed(2)+' s';
const scrub=s=>s.replace(/https?:\/\/[^\s]+/gi,'[link]');

export function createAiPanel(api){
  const sessions=new Map();
  let openSession=null, root, updates;
  const state=()=>{
    const project=api.project().id;
    if(!sessions.has(project))sessions.set(project,{attachments:[],chat:[],workflow:'assistant',provider:'local',mode:'fast',prompt:'',endpoint:'',evidence:false,stage:'',current:null,preview:false,consent:false,voice:'alloy',sound:'whoosh',soundDuration:1,autoApply:true});
    return sessions.get(project);
  };
  function render(target){
    root=target;
    const s=state();openSession=s;
    function refresh(){if(root?.isConnected&&openSession===s&&state()===s&&api.isOpen())render(root);}
    updates=refresh;
    const pane=root.closest('aside'),scroll=pane?.scrollTop??0;
    const chatScroll=root.querySelector('.ai-chat'),atBottom=!chatScroll||chatScroll.scrollHeight-chatScroll.scrollTop-chatScroll.clientHeight<35,oldChatTop=chatScroll?.scrollTop??0;
    root.replaceChildren();root.classList.add('ai-workspace');
    const settings=el('details',{open:s.settings},el('summary',{textContent:'Provider and privacy'}));
    settings.ontoggle=()=>s.settings=settings.open;
    const workflow=select(Object.entries(formats),s.workflow,v=>{s.workflow=v;s.consent=false;s.waitingConsent=false;refresh();},'Editing mode');
    const provider=select([['local','Local analysis & presets'],['nexus','ORIVANE account provider'],['compatible','Compatible model endpoint']],s.provider,v=>{s.provider=v;s.settings=true;s.consent=false;refresh();},'AI provider');
    const modes=select([['fast','Fast'],['thinking','Thinking'],['pro','Pro']],s.mode,v=>{s.mode=v;s.settings=true;s.consent=false;refresh();},'Model mode');
    modes.disabled=s.provider==='local'||!!s.current;workflow.disabled=provider.disabled=!!s.current;
    const endpoint=el('input',{type:'url',value:s.endpoint,placeholder:'https://example.net/plan',ariaLabel:'Compatible planner endpoint',oninput:e=>{s.endpoint=e.target.value;s.consent=false;consent.checked=false;}});
    const descriptor=s.provider==='nexus'?'ORIVANE receives your prompt and editing measurements. This provider uses text only.':s.provider==='compatible'?'Use your separately hosted model adapter. Frame evidence requires a vision-enabled adapter.':'Media analysis and automatic assembly run on this device.';
    endpoint.disabled=!!s.current;
    settings.append(provider,modes,...(s.provider==='compatible'?[endpoint,el('label',{},el('input',{type:'checkbox',checked:s.evidence,disabled:!!s.current,onchange:e=>{s.evidence=e.target.checked;s.settings=true;s.consent=false;refresh();}}),' Include sampled JPEGs')]:[]),small(descriptor));
    const consent=el('input',{type:'checkbox',disabled:!!s.current,checked:s.consent,onchange:e=>s.consent=e.target.checked,ariaLabel:'Approve this model request'});
    const consentLabel=el('label',{className:'ai-consent'},consent,s.workflow==='captions'?'Approve sending up to two minutes of decoded mono audio to the configured transcription service.':s.workflow==='voiceover'?'Approve sending narration text to the configured speech service.':s.provider==='compatible'&&s.evidence?
      'Approve sending this request, local measurements and up to four sampled images to the configured endpoint.':
      'Approve sending this request and local measurements to the selected provider.');
    if(s.provider!=='local')settings.append(consentLabel);
    root.append(el('div',{className:'ai-header'},el('strong',{textContent:'ORIVANE AI 2.0'}),small('Plan → Preview → Apply · Undo anytime')),workflow,settings,small('Playhead '+fmt(api.time())+' · '+(api.selected()?'clip selected':'whole timeline')));
    const picker=el('input',{type:'file',multiple:true,accept:supported,hidden:true});
    picker.onchange=()=>{const files=[...picker.files];picker.value='';void attach(files,s);};
    const library=select([['','Choose project media'],...api.project().media.filter(m=>m.kind!=='font').map(m=>[m.id,m.name])],'',v=>{
      if(v)void addLibrary(s,v);},'Attach project media');
    const attachButton=btn('Attach files',()=>picker.click());attachButton.disabled=library.disabled=!!s.current;
    const drop=el('div',{className:'ai-drop'},line(attachButton,picker,library));
    drop.ondragover=e=>{e.preventDefault();drop.classList.add('over');};
    drop.ondragleave=()=>drop.classList.remove('over');
    drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');void attach([...e.dataTransfer.files],s);};
    root.append(drop);
    const useSources=btn('Use timeline sources',()=>void addTimelineSources(s));useSources.disabled=!!s.current;root.append(useSources);
    const files=el('div',{className:'ai-files'});
    for(const a of s.attachments){
      const inFocus=!!s.focus&&s.focus===a.id;
      const title=btn(a.name,()=>{s.focus=inFocus?null:a.id;s.consent=false;refresh();},'Focus '+a.name);
      title.setAttribute('aria-pressed',String(inFocus));title.className='ai-file-name';
      const role=el('label',{},el('input',{type:'checkbox',checked:!!a.reference,onchange:e=>{a.reference=e.target.checked;s.consent=false;consent.checked=false;}}),'Reference');
      const remove=btn('×',()=>{s.attachments=s.attachments.filter(f=>f!==a);release(a);if(inFocus)s.focus=null;s.consent=false;refresh();},'Remove '+a.name);
      remove.disabled=title.disabled=!!s.current;role.querySelector('input').disabled=!!s.current;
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
        if(audio&&Number.isFinite(audio.rmsDb))details.append(small(`Audio · ${audio.rmsDb.toFixed(1)} dBFS RMS · ${audio.peakDb.toFixed(1)} dBFS peak · ${(audio.clippedFraction*100).toFixed(2)}% clipped`));
        if(a.analysis.audioIssue)details.append(small('Audio unavailable: '+a.analysis.audioIssue));
        card.append(details);
      }
      files.append(card);
    }
    if(s.attachments.length)root.append(files);
    const transcript=el('div',{className:'ai-chat',role:'log',ariaLabel:'Project chat'});
    for(const message of s.chat.slice(-14))transcript.append(el('div',{className:'ai-message '+message.role},small(message.role==='user'?'You':message.label??'ORIVANE'),el('p',{textContent:message.content})));
    if(s.chat.length)root.append(transcript);
    const prompt=el('textarea',{placeholder:s.workflow==='voiceover'?'Enter the narration to generate…':s.workflow==='captions'?'Optional: attach audio or select a video clip.':'Describe an edit or ask about a clip…',rows:4,maxLength:1300,value:s.prompt,ariaLabel:'Editing request',oninput:e=>{s.prompt=e.target.value;s.consent=false;consent.checked=false;}});
    prompt.disabled=!!s.current;prompt.onkeydown=e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();void submit(s,false);}};
    if(s.workflow==='sound'){
      root.append(small('Procedural sound design · generated locally, no provider required'),select(soundPresets,s.sound,v=>s.sound=v,'Sound preset'),el('label',{},'Duration (seconds)',el('input',{type:'number',value:s.soundDuration,min:.15,max:8,step:.1,onchange:e=>s.soundDuration=e.target.valueAsNumber,disabled:!!s.current})));
    }else if(s.workflow==='voiceover'){
      root.append(small('Requires compatible /plan adapter with speech enabled.'),select(['alloy','echo','fable','onyx','nova','shimmer'],s.voice,v=>{s.voice=v;s.consent=false;consent.checked=false;},'Speech voice'));
    }else if(s.workflow==='captions')root.append(small('Requires compatible /plan adapter with timestamped transcription. Captions are placed on the selected clip or at the playhead.'));
    else if(['automatic','director'].includes(s.workflow)){root.append(el('label',{className:'ai-consent'},el('input',{type:'checkbox',checked:s.autoApply,disabled:!!s.current,onchange:e=>s.autoApply=e.target.checked}),' Auto-apply verified, append-only edits (undo available)'));}
    else if(s.workflow==='assistant'){
      const quick=[['Cinematic','Make it cinematic'],['Animate','Animate zoom'],['Split','Split at playhead'],['Close gaps','Close gaps'],['Remove silence','Remove silence']];
      const items=quick.map(([name,value])=>{const b=btn(name,()=>{s.prompt=value;s.consent=false;refresh();});b.disabled=!!s.current;return b;});root.append(el('div',{className:'ai-quick'},...items));
    }
    const send=btn(s.workflow==='captions'?'Transcribe':s.workflow==='sound'||s.workflow==='voiceover'?'Generate':s.workflow==='repair'?'Check & repair':'Send',()=>void submit(s,false)), analyze=btn('Analyze locally',()=>void analyzeOnly(s)), retry=btn('Retry',()=>void submit(s,true));
    const cancel=btn('Cancel',()=>{s.current?.abort();s.stage='Canceling';refresh();}); const undo=btn('Undo last edit',()=>api.undo());
    send.disabled=analyze.disabled=retry.disabled=!!s.current;cancel.disabled=!s.current;
    retry.hidden=!s.failed;
    consentLabel.hidden=s.provider==='local';
    send.className='primary';const stage=el('output',{className:'ai-stage',textContent:s.stage,ariaLive:'polite'});
    if(s.current)stage.prepend(el('span',{className:'ai-spinner',ariaHidden:'true'}));
    if(s.waitingConsent)stage.classList.add('ai-notice');if(s.failed)stage.classList.add('ai-error');
    root.append(el('div',{className:'ai-composer'},...(['sound','captions','repair'].includes(s.workflow)?[]:[prompt]),line(send,analyze,cancel,retry),stage));
    if(s.audit?.length){const audit=el('details',{className:'ai-audit',open:s.auditOpen},el('summary',{textContent:'Operation checks · '+s.audit.length}));audit.ontoggle=()=>s.auditOpen=audit.open;
      for(const row of s.audit)audit.append(small(row.number+'. '+row.operation+' · '+row.state+(row.reason?' — '+row.reason:'')));root.append(audit);}
    if(s.proposal){
      const preview=btn(s.preview?'Before':'Preview after',()=>{
        try{s.preview=!s.preview;api.preview(s.preview?review(s).draft:null);refresh();}catch(e){issue(s,e);}
      });
      const replace=btn('Reject',()=>{clearProposal(s);refresh();});
      const approve=btn('Approve edits',()=>void approvePlan(s));
      const proposal=el('section',{className:'ai-proposal'},el('h3',{textContent:'Review proposed edit'}),small(s.proposal.summary));
      if(s.proposal.issues?.length)proposal.append(small('Remaining checks: '+s.proposal.issues.map(w=>w.code).join(' · ')));
      const json=el('details',{},el('summary',{textContent:'Edit operations'}),el('textarea',{rows:10,className:'full',ariaLabel:'Review editing operations',value:s.proposal.text,oninput:e=>s.proposal.text=e.target.value}));
      preview.disabled=approve.disabled=replace.disabled=!!s.current;approve.className='primary';
      proposal.append(json,line(preview,approve,replace));root.append(proposal);
    }
    const memory=el('details',{},el('summary',{textContent:'Project preferences'}));
    const preference=el('textarea',{value:api.project().aiMemory??'',rows:3,maxLength:500,ariaLabel:'Project preferences'});
    memory.append(preference,line(btn('Save preferences',()=>{api.memory(preference.value.slice(0,500));}),btn('Clear',()=>api.memory(undefined))),small('Saved only in this project. Included in remote requests only after approval.'));
    const clear=btn('Clear chat & attachments',()=>{
      if(s.current)return;
      clearProposal(s);for(const a of s.attachments)release(a);
      s.attachments=[];s.chat=[];s.audit=[];s.turn=null;s.focus=null;s.consent=false;s.stage='';s.prompt='';refresh();
    });
    clear.disabled=!!s.current;
    root.append(line(undo,clear),memory);
    if(pane)pane.scrollTop=scroll;if(s.follow){s.follow=false;stage.scrollIntoView({block:'nearest'});}transcript.scrollTop=atBottom?transcript.scrollHeight:oldChatTop;
  }

  function issue(s,e){s.follow=true;s.failed=e.name!=='AbortError';s.stage=e.name==='AbortError'?'Canceled':e.message;api.event(e.name==='AbortError'?'canceled':'failed');updates?.();}
  function release(a){if(a.localThumb)URL.revokeObjectURL(a.thumb);}
  function clearProposal(s){s.proposal=null;s.preview=false;if(state()===s)api.preview(null);}
  function safeText(value){return scrub(value.slice(0,1600));}
  async function addLibrary(s,mid){
    try{
      if(s.current)throw Error('Finish or cancel the current task before attaching media.');
      if(s.attachments.length>=8)throw new Error('Attach up to eight files per project chat.');
      if(s.attachments.some(a=>a.mediaId===mid))return;
      const m=api.project().media.find(m=>m.id===mid), blob=await blobFor(m);
      if(!blob)throw new Error('Relink '+m.name+' first.');
      if(state()!==s)return;
      s.attachments.push({id:id(),mediaId:m.id,blob,kind:m.kind,name:m.name,duration:m.duration,thumb:api.thumb(m)});
      s.consent=false;updates?.();
    }catch(e){issue(s,e);}
  }
  async function addTimelineSources(s){
    const ids=[...new Set(api.project().clips.filter(c=>c.media&&['video','audio','image'].includes(c.kind)).map(c=>c.media))];
    for(const mid of ids){if(state()!==s||s.attachments.length>=8)break;await addLibrary(s,mid);}
    s.focus=null;s.consent=false;updates?.();
  }
  async function attach(files,s){
    if(s.current){issue(s,new Error('Wait for analysis or cancel before adding files.'));return;}
    const task=new AbortController();s.current=task;const failures=[];
    try{
      for(const [i,file] of files.slice(0,8-s.attachments.length).entries()){
        task.signal.throwIfAborted();
        const fingerprint=[file.name,file.size,file.lastModified].join('|');if(s.attachments.some(a=>a.fingerprint===fingerprint))continue;
        try{
        if(file.size>480_000_000)throw new Error('Attachment exceeds 480 MB.');
        s.stage='Preparing attachment '+(i+1)+' of '+Math.min(files.length,8);updates?.();
        const a={id:id(),blob:file,name:file.name,duration:0,fingerprint};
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
        }catch(error){task.signal.throwIfAborted();failures.push(file.name+' — '+error.message);}
      }
      s.stage=s.attachments.length+' local attachments · ready';if(failures.length){s.stage+=' · '+failures.join(' · ');s.failed=true;api.event('failed');}
    }catch(e){issue(s,e);}
    finally{s.current=null;updates?.();}
  }
  function picked(s){return s.focus?s.attachments.filter(a=>a.id===s.focus):[...s.attachments];}

  function workerTask(a,signal,progress,type='scan',resultType='scan-result'){
    return new Promise((resolve,reject)=>{
      signal.throwIfAborted();
      const worker=new Worker(new URL('./export-worker.js',import.meta.url),{type:'module'});
      let done=false;const finish=(error,result)=>{if(done)return;done=true;signal.removeEventListener('abort',cancel);clearTimeout(timeout);worker.terminate();error?reject(error):resolve(result);};
      const cancel=()=>finish(signal.reason);
      const timeout=setTimeout(()=>finish(new Error('Local media analysis timed out. Try a shorter clip.')),65_000);
      signal.addEventListener('abort',cancel,{once:true});
      worker.onerror=()=>finish(new Error('Media analysis worker failed.'));
      worker.onmessage=({data})=>{
        if(data.type==='scan-progress')progress(data.stage+(data.total>1?' · '+data.done+'/'+data.total:''));
        if(data.type==='error')finish(new Error(data.message));
        if(data.type===resultType)finish(null,data);
      };
      worker.postMessage({type,id:a.id,blob:a.blob,kind:a.kind,duration:a.duration,from:a.from??0,span:a.span});
    });
  }
  async function analyze(s,files){
    const sequence=files.filter(a=>['image','video','audio'].includes(a.kind)&&!a.analysis);
    for(const [i,a] of sequence.entries()){
      const signal=s.current.signal;signal.throwIfAborted();
      const progress=message=>{s.stage=message+' · attachment '+(i+1)+'/'+sequence.length;updates?.();};
      progress('Decoding');
      let result;try{result=await workerTask(a,signal,progress);}catch(error){if(signal.aborted)throw signal.reason;throw Error(a.name+' could not be analyzed. '+error.message+' Try a browser-compatible video or audio codec.');}
      if(a.kind==='video'&&!result.analysis.frames)throw Error(a.name+' returned no readable frames.');
      a.analysis=result.analysis;a.evidence=result.evidence;
      if(!a.thumb&&a.evidence[0]){a.thumb=URL.createObjectURL(a.evidence[0].blob);a.localThumb=true;}
      api.event('analysis_complete');
    }
  }
  async function analyzeOnly(s){
    if(s.current)return;
    if(!s.attachments.length){const c=api.project().clips.find(c=>c.id===api.selected());if(c?.media)await addLibrary(s,c.media);}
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
    if(s.proposal.cached?.text===s.proposal.text)return s.proposal.cached.result;
    const draft=structuredClone(s.proposal.base);
    const ops=validateOperations(JSON.parse(s.proposal.text));
    const audit=[];s.audit=audit;const artifacts=applyPlan(draft,ops,audit);
    if(s.proposal.beats&&s.proposal.original===s.proposal.text)draft.beats=[...new Set([...draft.beats,...s.proposal.beats])].sort((a,b)=>a-b).slice(0,4000);
    const issues=verifyTimeline(draft,s.proposal.available);
    const result={draft,issues,ops,artifacts,audit};s.proposal.cached={text:s.proposal.text,result};return result;
  }
  function appendReply(s,content,label='Studio',remote=false){
    s.chat.push({role:'assistant',content,label,remote});s.chat=s.chat.slice(-30);s.follow=true;
  }
  async function commitPlan(s){
    const {draft,issues,ops,artifacts,audit}=review(s);
    const existing=new Set(verifyTimeline(s.proposal.base,s.proposal.available).map(i=>i.code+':'+i.id));
    if(issues.some(i=>i.severity==='error'&&!existing.has(i.code+':'+i.id)))throw Error('Resolve new blocking timeline checks before approval.');
    api.commit(draft,artifacts);
    if(JSON.stringify(api.project().clips)!==JSON.stringify(draft.clips))throw Error('The saved timeline does not match the verified plan.');
    for(const entry of audit)entry.state='applied';
    api.event('plan_applied');clearProposal(s);s.stage=ops.length+' verified operations applied · '+draft.clips.length+' timeline clips';s.follow=true;
  }
  async function approvePlan(s){
    if(s.current||!s.proposal)return;try{await commitPlan(s);updates?.();}catch(e){issue(s,e);}
  }

  async function submit(s,retry){
    if(s.current)return;
    const typed=['captions','repair','sound'].includes(s.workflow)?'':s.prompt.trim()||(retry?s.turn?.prompt??'':'');
    if(!typed&&!['repair','captions','sound'].includes(s.workflow)){issue(s,new Error('Enter an editing request.'));return;}
    if(s.workflow==='assistant'&&!s.attachments.length&&/^(?:analy|what|scene|when|where|why|quality|motion|beat|remove silence)/i.test(typed)){const c=api.project().clips.find(c=>c.id===api.selected());if(c?.media)await addLibrary(s,c.media);}
    const files=picked(s);
    const request=typed||formats[s.workflow];
    const automatic=isAssembly(s.workflow,request,files.some(a=>['video','image'].includes(a.kind)&&!a.reference));
    if(!reuseTurn(s.turn,request)||s.turn.workflow!==s.workflow)s.turn={prompt:request,status:'new',workflow:s.workflow};
    const turn=s.turn;if(!turn.message){turn.message={role:'user',content:request,remote:false};s.chat.push(turn.message);}s.follow=true;
    let provider=s.workflow==='sound'?'local':s.provider, images=[];
    if(['captions','voiceover'].includes(s.workflow)&&provider!=='compatible'){s.settings=true;turn.status='awaiting-consent';issue(s,Error('Choose Compatible model endpoint and configure the media-enabled adapter.'));return;}
    if(provider!=='local'&&!s.consent){s.settings=true;s.waitingConsent=true;turn.status='awaiting-consent';s.stage='Approve this model request under Provider and privacy, then send again. Your message is kept.';updates?.();return;}
    s.waitingConsent=false;s.consent=false;clearProposal(s);s.audit=[];turn.status='running';
    s.current=new AbortController();s.failed=false;s.stage='Preparing request';updates?.();
    const signal=s.current.signal, endpoint=s.endpoint, requestedMode=s.mode, useEvidence=s.evidence, workflow=s.workflow,before=s.chat.filter(c=>c!==turn.message&&c.remote===provider).map(({role,content})=>({role,content}));
    try{
      if(provider==='compatible')safeEndpoint(endpoint);
      if(automatic&&!files.some(a=>['video','image'].includes(a.kind)&&!a.reference))throw Error('Attach a source video or image first, or use timeline sources.');
      if(automatic&&wantsMusic(request)&&!files.some(a=>a.kind==='audio'&&!a.reference))throw Error('Attach the music you want me to use, or ask for an edit without music.');
      let generated=null, cues=null, captionClip=null;
      const playhead=api.time();
      if(workflow==='captions'){
        const selected=api.project().clips.find(c=>c.id===api.selected()&&['audio','video'].includes(c.kind));
        const attached=files.find(a=>!a.reference&&['audio','video'].includes(a.kind));
        const media=selected&&api.project().media.find(m=>m.id===selected.media);
        const startProject=api.project();
        const source=attached??(media&&{id:media.id,mediaId:media.id,kind:media.kind,duration:media.duration,blob:await blobFor(media)});
        if(!source?.blob)throw Error('Attach one audio/video file or select a linked source clip.');
        captionClip=selected?.media===source.mediaId?selected:null;
        if(captionClip&&(captionClip.reverse||captionClip.freeze||captionClip.envelope))throw Error('Automatic captions require forward constant-speed audio.');
        s.stage='Extracting local mono audio (up to 120 seconds)';updates?.();
        const audio=await workerTask({...source,from:captionClip?.offset??0,span:captionClip?captionClip.duration*captionClip.rate:undefined},signal,()=>{},'extract-wav','wav');
        if(api.project()!==startProject)throw Error('Timeline changed during caption preparation. Retry.');
        s.stage='Waiting for timestamped speech recognition';updates?.();
        const answer=await mediaRequest(endpoint,'transcribe',audio.wav,signal);
        if(api.project()!==startProject)throw Error('Timeline changed during transcription. Retry.');
        const transcript=transcriptCues(answer.segments,audio.duration).map(c=>({...c,start:c.start+audio.from}));
        cues=timelineCaptions(transcript,captionClip,playhead);
      }else if(workflow==='voiceover'||workflow==='sound'){
        s.stage=workflow==='sound'?'Synthesizing sound locally':'Generating narration with selected model';updates?.();
        const blob=workflow==='sound'?designSound(s.sound,s.soundDuration):await mediaRequest(endpoint,'speech',{text:typed,voice:s.voice},signal);
        signal.throwIfAborted();if(state()!==s)throw new DOMException('Project changed','AbortError');
        const name=workflow==='sound'?s.sound+'.wav':'AI voiceover.'+(blob.type.includes('wav')?'wav':blob.type.includes('ogg')?'ogg':'mp3');
        const a={id:id(),kind:'audio',name,blob};Object.assign(a,await inspect(blob,a));
        signal.throwIfAborted();if(state()!==s)throw new DOMException('Project changed','AbortError');
        a.mediaId=await api.importAttachment(a,signal);generated=a;
      }else await analyze(s,files);
      const shouldImport=automatic;
      if(shouldImport||provider!=='local'&&workflow==='assistant'&&files.some(a=>!a.reference&&['video','image','audio'].includes(a.kind)))await ensureMedia(s,files);
      if(state()!==s)throw new DOMException('Project changed','AbortError');
      const base=api.project(), available=await availableMedia(base), diagnostics=verifyTimeline(base,available);
      let ops,message,result,label='Local tools',usedRemote=false;
      const localAssembly=()=>{
        result=assemble(base,files,files.find(a=>a.reference&&a.analysis)?.analysis,typed);
        ops=[...result.ops];
        const shots=result.ops.filter(o=>o.type==='insert'&&o.ref);
        for(const [i,d] of result.decorations.entries()){
          const shot=shots[i],id=shot.ref;
          const source=base.media.find(m=>m.id===shot.id);
          ops.push({type:'keyframe',id,key:'scale',time:0,value:1.04,ease:'linear'},
            {type:'keyframe',id,key:'scale',time:d.span,value:1.12,ease:'bezier',handles:[.36,.1,.25,1]},
            {type:'transition',id,effect:i?'flash':'fade',duration:i?.21:.35},
            {type:'property',id,key:'contrast',value:1.18},
            {type:'property',id,key:'saturation',value:d.purple?1.18:.82},
            {type:'stack',id,effects:[{name:'vignette',amount:.58},...(d.purple?[{name:'glow',amount:.35}]:[])]});
          if(source.kind==='video'&&result.ops.some(o=>base.media.find(m=>m.id===o.id)?.kind==='audio'))ops.push({type:'audio',id,muted:true});
          if(d.motion&&source.kind==='video'&&d.span>.2)ops.push({type:'velocity',id,points:[{time:0,value:1,ease:'linear'},{time:d.span*.35,value:.72,ease:'in-out'},{time:d.span,value:1,ease:'in-out'}]});
        }
        return 'Local automatic assembly used decoded motion samples and '+result.beats.length+' detected beat markers.';
      };

      if(cues){
        ops=cues;
        message=cues.length?`Speech recognition returned ${cues.length} editable timestamped captions. Review the words and timing before applying.`:'No speech segments landed in the scanned/selected range.';
      }else if(generated){
        ops=[{type:'insert',id:generated.mediaId,start:playhead,duration:Math.min(generated.duration,3600-playhead)}];
        message=workflow==='sound'?'A locally synthesized sound is ready for preview and placement.':'The speech model returned an audio file ready for preview and placement.';
      }else if(provider!=='local'){
        try{
        const context=workspaceContext(base,api.selected(),api.time(),files,automatic?'automatic':workflow,base.aiMemory,diagnostics.slice(0,15),api.exportSettings());
        if(provider==='compatible'&&useEvidence){
          images=await toImages(files);
          if(/preview|black frame|this part/i.test(typed)&&images.length<4){
            const frame=await api.capture();
            if(frame)images.push(...await toImages([{id:'editor-preview',evidence:[{time:api.time(),blob:frame}]}]).then(x=>x.slice(0,1)));
          }
        }
        s.stage=images.length?'Waiting for vision-capable endpoint · '+images.length+' JPEGs':'Waiting for '+(provider==='nexus'?'ORIVANE '+s.mode:'configured model');updates?.();
        const answer=await planWithProvider({provider,endpoint,mode:requestedMode,prompt:typed||'Diagnose this timeline and propose reversible corrections',context,history:before,images,signal,progress:stage=>{s.stage=stage+' · ORIVANE';updates?.();}});
        ops=answer.operations;message=answer.reply;if(automatic&&!ops.some(op=>op.type==='insert'))throw Error('The model returned no media placement.');
        usedRemote=true;label=answer.model?'Model · '+answer.model:'Configured model';
        }catch(error){signal.throwIfAborted();if(!automatic)throw error;api.event('failed');message=error.message+' '+localAssembly();}
      }else if(shouldImport){
        message=localAssembly();
      }else if(s.workflow==='repair'){
        const repaired=repairPlan(base,available,diagnostics);ops=repaired.operations;
        message=diagnostics.length?`${ops.length} reversible repair operations; ${repaired.unresolved.length} checks require review or relinking.\n`+diagnostics.map(d=>d.code+' · '+d.severity).join('\n'):'Timeline structure passed local checks.';
      }else if(/^remove silence(?: from selected clip)?$/i.test(typed)){
        const c=base.clips.find(c=>c.id===api.selected()),source=files.find(a=>a.mediaId===c?.media);
        if(!c||!source?.analysis?.audio)throw Error('Select a linked clip with decoded audio and analyze its source.');
        if(c.offset+c.duration*c.rate>source.analysis.scannedSeconds+.05)throw Error('Silence removal requires the selected source range to fit the first 120 seconds of analysis.');
        ops=silencePlan(c,source.analysis.audio.silent);message=ops.length?'Measured silence cut from a copy of the selected clip. Other tracks stay in place.':'No sustained silence detected in the selected range.';
      }else if(files.length&&/^(?:analy|what|scene|when|where|why|quality|motion|beat)/i.test(typed)){
        const relevant=files.filter(a=>a.analysis);
        if(!relevant.length)throw Error('No decoded audio or visual evidence for this attachment.');
        message=relevant.map(a=>a.name+' · '+a.analysis.frames+' frames · scene candidates '+(a.analysis.cuts.map(([t])=>fmt(t)).join(', ')||'none')+' · '+(a.analysis.audio?.beats.length??0)+' beat onsets').join('\n');
        ops=[];
      }else if(/subtitle|caption/i.test(typed)&&files.some(a=>a.cues?.length)){
        ops=files.flatMap(a=>(a.cues??[]).map(c=>({type:'caption',...c})));
        message='Parsed timestamped caption cues from the attachment.';
      }else{
        ops=offlinePlan(typed,base,api.selected(),playhead);
        message='A local editing preset is ready for review.';
      }
      signal.throwIfAborted();
      if(api.project()!==base)throw Error('The timeline changed during planning. Retry against the updated project.');
      if(cues||generated)label=provider==='local'?'Local tools':'Media model';
      if(ops.length){
        const proposal=()=>{
        const text=JSON.stringify(validateOperations(ops),null,2);
        s.proposal={base,available,text,original:text,beats:result?.beats,
          summary:ops.length+' proposed operations'};
        s.proposal.issues=review(s).issues;};
        try{proposal();}catch(error){s.proposal=null;if(!automatic||!usedRemote)throw error;api.event('failed');usedRemote=false;label='Local tools';message='Model plan failed validation. '+localAssembly();proposal();}
        api.event('plan_checked');
        if(automatic&&s.autoApply&&isAppendOnly(ops)){await commitPlan(s);message+=' Appended to the timeline; Undo removes the edit.';}
        else s.stage='Plan validated · review before applying';
      }else s.stage='Analysis complete · no timeline changes';
      turn.message.remote=usedRemote?provider:false;appendReply(s,message||'A validated edit is ready for review.',label,usedRemote?provider:false);turn.status='done';if(s.prompt.trim()===typed)s.prompt='';
    }catch(e){turn.status=e.name==='AbortError'?'canceled':'failed';if(e.name!=='AbortError')appendReply(s,e.message);issue(s,e);}
    finally{s.current=null;updates?.();}
  }
  return {render,resetPreview:()=>{const s=state();if(s.preview){s.preview=false;api.preview(null);}}};
}
