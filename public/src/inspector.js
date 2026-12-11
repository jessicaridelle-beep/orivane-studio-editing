import { blends, clamp, defaults, eases, editable, fields, putKey, sourceTime, transitions, value } from './model.js';
export const labels={x:'Position X',y:'Position Y',scale:'Scale',rotation:'Rotation',opacity:'Opacity',anchorX:'Anchor X',anchorY:'Anchor Y',blur:'Blur',brightness:'Brightness',contrast:'Contrast',saturation:'Saturation',hue:'Hue',volume:'Volume',intensity:'Effect strength',maskX:'Mask X',maskY:'Mask Y',temperature:'Temperature',tint:'Tint',exposure:'Exposure (stops)',gamma:'Gamma',lift:'Lift',gain:'Gain',velocity:'Playback speed'};

export function el(tag,props={},...children){
  const node=document.createElement(tag);Object.assign(node,props);node.append(...children);return node;
}
export function btn(label,action,title){return el('button',{textContent:label,type:'button',onclick:action,title:title??label});}
export function select(options,value,fn,aria){
  const node=el('select',{onchange:e=>fn(e.target.value)});
  if(aria)node.setAttribute('aria-label',aria);
  for(const item of options){const [v,l]=Array.isArray(item)?item:[item,item];node.add(new Option(l,v,false,String(v)===String(value)));}
  return node;
}
export function number(label, v, min, max, step, update){
  return el('label',{className:'field'},label,el('input',{type:'number',value:Number(v.toFixed(3)),min,max,step,onchange:e=>{
    if(Number.isFinite(e.target.valueAsNumber))update(clamp(e.target.valueAsNumber,min,max));
  }}));
}
const field=(label,node)=>el('label',{className:'field'},label,node);
const check=(label,v,fn)=>el('label',{},el('input',{type:'checkbox',checked:v,onchange:e=>fn(e.target.checked)}),label);
const grid=(...nodes)=>el('div',{className:'field-grid'},...nodes);
function block(name,open,...nodes){return el('details',{className:'inspector-block',open},el('summary',{textContent:name}),...nodes);}
const row=(...nodes)=>el('div',{className:'flex wrap'},...nodes);
export function createInspector(root,state){
  const settings={key:'scale',ease:'in-out',handles:[.25,.1,.25,1],open:new Set(['Transform']),before:false,keyCopy:null};
  function render(p,c){
    root.replaceChildren();
    if(!c){root.append(el('p',{className:'muted',textContent:'Select a clip to edit its transform, timing, effects, and keyframes.'}));return;}
    const fieldset=el('fieldset',{disabled:!editable(p,c)});
    fieldset.style.cssText='padding:0;border:0;min-width:0;display:grid;gap:8px;margin:0';
    root.append(fieldset);
    const change=(fn,redraw=true)=>state.patch(c.id,fn,redraw);
    const prop=(k,v)=>change(c=>{c.props[k]=v;},false);
    const props=keys=>grid(...keys.map(k=>number(labels[k],c.props[k]??defaults[k],fields[k][1],fields[k][2],['rotation','hue'].includes(k)?1:.01,v=>prop(k,v))));
    const tool=(name,...nodes)=>{
      const d=block(name,settings.open.has(name),...nodes);
      d.ontoggle=()=>d.open?settings.open.add(name):settings.open.delete(name);
      fieldset.append(d);
    };
    const h=el('div',{},el('strong',{textContent:c.name}),el('p',{className:'muted',textContent:c.kind.toUpperCase()+' · '+c.duration.toFixed(2)+' s'}));
    fieldset.append(h);
    const fit=(item, key, v)=>{
      const m=p.media.find(m=>m.id===item.media);
      const maximum=m&&['video','audio'].includes(item.kind)&&!item.freeze&&!item.envelope?(item.reverse?item.offset:m.duration-item.offset)/item.rate:3600;
      item[key]=key==='duration'?Math.max(.02,Math.min(v,maximum,3600-item.start)):Math.min(v,3600-item.duration);
    };
    tool('Timing',grid(number('Start (s)',c.start,0,3599,.01,v=>change(x=>fit(x,'start',v))),number('Duration (s)',c.duration,.02,3600,.01,v=>change(x=>fit(x,'duration',v))),
      number('Source in (s)',c.offset,0,p.media.find(m=>m.id===c.media)?.duration??3600,.01,v=>change(x=>{x.offset=v;fit(x,'duration',x.duration);}))),
      ['video','audio'].includes(c.kind)?grid(number('Speed',c.rate,.1,8,.01,v=>change(x=>{x.rate=v;x.envelope=null;fit(x,'duration',x.duration);})),
        el('div',{className:'checks'},check('Reverse',c.reverse,v=>change(x=>{const m=p.media.find(m=>m.id===x.media);x.offset=clamp(x.offset+(v?1:-1)*x.duration*x.rate,0,m?.duration??3600);x.reverse=v;fit(x,'duration',x.duration);})),
          check('Freeze',c.freeze,v=>change(x=>{if(v)x.offset=Math.max(0,sourceTime(x,state.time()));x.freeze=v;fit(x,'duration',x.duration);})))):
        el('span'));
    if(c.kind!=='audio'){
      tool('Transform',props(['x','y','scale','rotation','opacity','anchorX','anchorY']));
      tool('Color',props(['brightness','contrast','saturation','hue','blur','temperature','tint','exposure','gamma','lift','gain']),
        btn(settings.before?'Restore grade':'Toggle grade comparison',()=>{settings.before=!settings.before;state.before(c.id,settings.before);render(p,c);}));
      tool('Transitions',grid(field('In',select(transitions,c.transition,v=>change(x=>x.transition=v))),
        field('Out',select(transitions,c.transitionOut,v=>change(x=>x.transitionOut=v))),number('Length (s)',c.transitionTime,.05,5,.05,v=>change(x=>x.transitionTime=v,false))));
      tool('Compositing',grid(field('Mask',select(['none','rect','circle','polygon'],c.mask,v=>change(x=>x.mask=v))),
        field('Blend',select(blends,c.blend,v=>change(x=>x.blend=v))),
        number('Mask size',c.maskSize,.05,1,.01,v=>change(x=>x.maskSize=v,false)),check('Invert mask',c.invert,v=>change(x=>x.invert=v))),props(['maskX','maskY']));
      tool('Effects',...c.effects.map((fx,i)=>el('div',{className:'effect-row'},el('strong',{textContent:fx.name}),
        el('input',{type:'range',min:0,max:2,step:.05,value:fx.amount,onchange:e=>change(x=>x.effects[i].amount=+e.target.value,false),ariaLabel:fx.name+' amount'}),
        btn('↑',()=>change(x=>{if(i>0)[x.effects[i],x.effects[i-1]]=[x.effects[i-1],x.effects[i]];}),'Move effect up'),
        btn('×',()=>change(x=>x.effects.splice(i,1)),'Remove effect'))));
    }
    if(c.kind==='text'){
      const textarea=el('textarea',{value:c.text,maxLength:800,rows:3,onchange:e=>change(x=>x.text=e.target.value),ariaLabel:'Caption text'});
      const fonts=[['system-ui','System'],['serif','Serif'],['monospace','Monospace'],...p.media.filter(x=>x.kind==='font').map(x=>['orivane-'+x.id,x.name])];
      tool('Text',textarea,grid(field('Font',select(fonts,c.font,v=>change(x=>x.font=v))),number('Size (% height)',c.textSize,1,50,.5,v=>change(x=>x.textSize=v,false)),
        field('Color',el('input',{type:'color',value:c.color,onchange:e=>change(x=>x.color=e.target.value,false)}))),
        el('div',{className:'checks'},...['outline','shadow','typewriter'].map(k=>check(k,c[k],v=>change(x=>x[k]=v)))));
    }
    if(c.kind==='audio'||c.kind==='video')tool('Audio',props(['volume']),grid(
      number('Fade in (s)',c.fadeIn,0,30,.1,v=>change(x=>x.fadeIn=v,false)),number('Fade out (s)',c.fadeOut,0,30,.1,v=>change(x=>x.fadeOut=v,false)),
      number('Bass (dB)',c.bass,-14,18,1,v=>change(x=>x.bass=v,false)),number('Echo',c.echo,0,.7,.01,v=>change(x=>x.echo=v,false))),
      el('div',{className:'checks'},check('Mute clip',c.muted,v=>change(x=>x.muted=v)),check('Normalize',c.normalize,v=>change(x=>x.normalize=v))));
    if(settings.key==='velocity'&&!['video','audio'].includes(c.kind))settings.key='scale';
    const key=settings.key, velocity=key==='velocity';
    const keys=velocity?(c.envelope?.keys??[]):(c.keys[key]??[]);
    const nums=velocity?[c.rate,.1,8]:fields[key];
    const g=el('canvas',{className:'graph',width:280,height:115,ariaLabel:'Keyframe graph'});
    const draw=()=>{
      const ctx=g.getContext('2d');ctx.clearRect(0,0,g.width,g.height);ctx.strokeStyle='#37304c';
      for(let x=12;x<g.width;x+=32){ctx.beginPath();ctx.moveTo(x,0);ctx.lineTo(x,g.height);ctx.stroke();}
      for(let y=14;y<g.height;y+=24){ctx.beginPath();ctx.moveTo(0,y);ctx.lineTo(g.width,y);ctx.stroke();}
      const all=[nums[0],...keys.map(k=>k.v)];let min=Math.min(...all),max=Math.max(...all);if(max-min<.02){min-=.5;max+=.5;}
      const margin=(max-min)*.2;min-=margin;max+=margin;
      const x=t=>10+t/c.duration*(g.width-20), y=v=>g.height-8-(v-min)/(max-min)*(g.height-16);
      ctx.strokeStyle='#ac85ff';ctx.lineWidth=2;ctx.beginPath();
      for(let i=0;i<=100;i++){
        const t=i/100*c.duration;
        const v=velocity?(Math.abs(sourceTime(c,c.start+t+.001)-sourceTime(c,c.start+t))/.001||c.rate):value(c,key,t);
        if(i)ctx.lineTo(x(t),y(v));else ctx.moveTo(x(t),y(v));
      }
      ctx.stroke();
      for(const k of keys){ctx.fillStyle='#eee0ff';ctx.fillRect(x(k.t)-3,y(k.v)-3,6,6);}
      g.onclick=e=>{const r=g.getBoundingClientRect();const t=clamp((e.clientX-r.left)/r.width,0,1)*c.duration;state.seek(c.start+t);};
    };
    const keyNumber=number('Value',velocity?c.rate:(c.props[key]??defaults[key]),nums[1],nums[2],.01,()=>{});
    const add=(entry)=>{
      const local=clamp(state.time()-c.start,0,c.duration);
      const v=entry?.v??keyNumber.lastElementChild.valueAsNumber;
      const mode=entry?.ease??settings.ease;
      const handles=mode==='bezier'?(entry?.handles??settings.handles):undefined;
      change(x=>{
        if(!velocity)putKey(x,key,local,v,mode,handles);
        else {
          const time=Math.round((local+(x.envelope?.origin??0))*1000)/1000;
          const previous=x.envelope?.keys??[];
          const keyframe={t:time,v:clamp(v,.1,8),ease:mode,...(handles?{handles:[...handles]}:{})};
          x.envelope={...(x.envelope??{origin:0,base:0}),keys:[...previous.filter(k=>Math.abs(k.t-time)>.0001),keyframe].sort((a,b)=>a.t-b.t)};
          const m=p.media.find(m=>m.id===x.media);
          if(m&&!x.freeze){
            let limit=x.duration;
            let position=sourceTime(x,x.start+limit);
            if(position<0||position>m.duration){
              let left=0,right=limit;
              for(let i=0;i<18;i++){limit=(left+right)/2;position=sourceTime(x,x.start+limit);if(position<0||position>m.duration)right=limit;else left=limit;}
              x.duration=Math.max(.02,left);
            }
          }
        }
      });
    };
    const keyOptions=[...Object.entries(labels).filter(([k])=>k!=='velocity'),...(c.kind==='video'||c.kind==='audio'?[['velocity',labels.velocity]]:[])];
    tool('Keyframes & curves',grid(field('Parameter',select(keyOptions,key,v=>{settings.key=v;render(p,c);})),field('Easing',select(eases,settings.ease,v=>{settings.ease=v;render(p,c);})),keyNumber),
      settings.ease==='bezier'?grid(...settings.handles.map((v,i)=>number(['X1','Y1','X2','Y2'][i],v,i%2?-1:0,i%2?2:1,.01,n=>settings.handles[i]=n))):el('span'),g,
      row(btn('Add key',()=>add()),btn('Copy key',()=>{settings.keyCopy=keys.reduce((a,b)=>!a||Math.abs(b.t+c.start-state.time())<Math.abs(a.t+c.start-state.time())?b:a,null);state.status(settings.keyCopy?'Keyframe copied':'No keyframe to copy');}),btn('Paste key',()=>{if(settings.keyCopy)add(settings.keyCopy);}),
        btn('Clear',()=>change(x=>{if(velocity)x.envelope=null;else delete x.keys[key];}))),
      el('small',{textContent:keys.length+' keyframes · Add at playhead'}));
    draw();
  }
  return render;
}
