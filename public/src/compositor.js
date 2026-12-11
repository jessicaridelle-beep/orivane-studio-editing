import { active, clamp, opacityAt, sourceTime, value } from './model.js';
import { GradeRenderer, gradeKeys, hasGrade } from './grade.js';
const tau = Math.PI*2;
const random = n => {const x=Math.sin(n*127.1+311.7)*43758.5453;return x-Math.floor(x);};
function dimensions(source){return [source.videoWidth??source.naturalWidth??source.displayWidth??source.width,source.videoHeight??source.naturalHeight??source.displayHeight??source.height];}
function canvas(w,h){if(typeof OffscreenCanvas!=='undefined')return new OffscreenCanvas(w,h);return Object.assign(document.createElement('canvas'),{width:w,height:h});}
function draw(ctx, source, x,y,w,h){if(typeof source.draw==='function')source.draw(ctx,x,y,w,h);else ctx.drawImage(source,x,y,w,h);}
function tint(background, ctx,w,h, opacity){ctx.fillStyle=background;ctx.globalAlpha*=opacity;ctx.fillRect(-w/2,-h/2,w,h);}

function text(ctx,c,w,h,local) {
  const size=Math.round(h*c.textSize/100);
  ctx.font='700 '+size+'px "'+c.font.replace(/["\\]/g,'')+'", system-ui';
  ctx.textAlign='center';ctx.textBaseline='middle';
  const lines=(c.typewriter?c.text.slice(0,Math.floor(c.text.length*clamp(local/Math.min(1.7,c.duration),0,1))):c.text).split('\n');
  ctx.fillStyle=c.color;
  if(c.shadow){ctx.shadowColor='#080514';ctx.shadowBlur=size*.22;ctx.shadowOffsetY=size*.08;}
  for(let i=0;i<lines.length;i++){
    const y=(i-(lines.length-1)/2)*size*1.14;
    if(c.outline){ctx.lineWidth=Math.max(2,size*.063);ctx.strokeStyle='#111124';ctx.strokeText(lines[i],0,y,w*.93);}
    ctx.fillText(lines[i],0,y,w*.93);
  }
}

function mask(ctx,c,w,h,local){
  if(c.mask==='none')return;
  const x=(value(c,'maskX',local)-.5)*w,y=(value(c,'maskY',local)-.5)*h;
  const d=c.maskSize;
  ctx.beginPath();
  if(c.invert)ctx.rect(-w*4,-h*4,w*8,h*8);
  if(c.mask==='circle')ctx.ellipse(x,y,w*d*.5,h*d*.5,0,0,tau);
  if(c.mask==='rect')ctx.rect(x-w*d/2,y-h*d/2,w*d,h*d);
  if(c.mask==='polygon'){ctx.moveTo(x,y-h*d/2);ctx.lineTo(x+w*d/2,y);ctx.lineTo(x,y+h*d/2);ctx.lineTo(x-w*d/2,y);ctx.closePath();}
  ctx.clip('evenodd');
}
function transition(ctx, name, p, w, h, sign) {
  if(name==='fade')ctx.globalAlpha*=p;
  if(name==='slide')ctx.translate((1-p)*w*sign,0);
  if(name==='zoom')ctx.scale(.65+p*.35,.65+p*.35);
  if(name==='spin')ctx.rotate((1-p)*.7*sign);
  if(name==='whip'){ctx.translate((1-p)**2*w*sign,0);ctx.globalAlpha*=p;}
  if(name==='wipe'){ctx.beginPath();ctx.rect(sign>0?-w/2:w/2-w*p,-h/2,w*p,h);ctx.clip();}
}
function overlay(ctx,fx,w,h,t){
  const n=fx.amount;
  if(!n)return;
  ctx.save();
  if(fx.name==='vignette'){
    const g=ctx.createRadialGradient(0,0,Math.min(w,h)*.18,0,0,Math.hypot(w,h)*.51);
    g.addColorStop(0,'transparent');g.addColorStop(1,'rgba(0,0,0,'+clamp(n*.8,0,1)+')');
    ctx.fillStyle=g;ctx.fillRect(-w/2,-h/2,w,h);
  }
  if(fx.name==='grain'||fx.name==='scanlines'){
    ctx.fillStyle='#eee6ff';ctx.globalAlpha*=n*.13;
    if(fx.name==='scanlines'){for(let y=-h/2;y<h/2;y+=4)ctx.fillRect(-w/2,y,w,1);}
    else for(let i=0;i<240;i++){const seed=i+Math.floor(t*24)*773;ctx.fillRect((random(seed)-.5)*w,(random(seed+900)-.5)*h,1+random(seed+45)*4,1);}
  }
  if(fx.name==='matrix'){
    ctx.fillStyle='#64ffb9';ctx.font=Math.max(9,Math.floor(h/31))+'px monospace';ctx.globalAlpha*=clamp(n*.72,0,1);
    const chars='01∆Σアオカサ'.split('');
    for(let i=0;i<24;i++)for(let j=0;j<9;j++){
      const r=random(i), y=((r*h+t*(28+r*160)+j*h/26)%h)-h/2;
      ctx.fillText(chars[Math.floor(random(Math.floor(t*8)+i*28+j)*chars.length)],(i/24-.49)*w,y);
    }
  }
  if(fx.name==='flash')tint('#ffffff',ctx,w,h,clamp(Math.max(0,Math.cos(t*7.5))**14*n*.5,0,1));
  ctx.restore();
}

function visual(ctx,c,source,w,h,t,quality){
  const l=t-c.start;
  const get=k=>value(c,k,l);
  const [fadeIn,fadeOut]=opacityAt(c,l);
  ctx.save();
  ctx.globalAlpha=clamp(get('opacity'),0,1);
  ctx.globalCompositeOperation=c.blend;
  ctx.translate(w*(.5+get('x')/100),h*(.5+get('y')/100));
  transition(ctx,c.transition,fadeIn,w,h,1);transition(ctx,c.transitionOut,fadeOut,w,h,-1);
  let blur=get('blur')*h/720;
  if(c.transition==='blur')blur+=(1-fadeIn)*14*h/720;
  if(c.transitionOut==='blur')blur+=(1-fadeOut)*14*h/720;
  const filters=['brightness('+get('brightness')+')','contrast('+get('contrast')+')','saturate('+get('saturation')+')','hue-rotate('+get('hue')+'deg)'];
  if(blur>.05&&quality!=='low')filters.push('blur('+blur.toFixed(2)+'px)');
  ctx.filter=filters.join(' ');
  ctx.rotate(get('rotation')*Math.PI/180);
  ctx.scale(Math.max(.02,get('scale')),Math.max(.02,get('scale')));
  ctx.translate((.5-get('anchorX'))*w,(.5-get('anchorY'))*h);
  mask(ctx,c,w,h,l);
  const [sw,sh]=source?dimensions(source):[0,0];
  const drawLayer=()=>{
    if(c.kind==='text'){text(ctx,c,w,h,l);return;}
    if(!sw||!sh)return;
    const s=Math.min(w/sw,h/sh);
    draw(ctx,source,-sw*s/2,-sh*s/2,sw*s,sh*s);
  };
  drawLayer();
  const flash=Math.max(c.transition==='flash'?(1-fadeIn)*.7:0,c.transitionOut==='flash'?(1-fadeOut)*.7:0);
  if(flash>.001){ctx.save();ctx.filter='none';tint('#f8ebff',ctx,w,h,flash);ctx.restore();}
  ctx.restore();
}

export class Compositor {
  constructor(target){this.canvas=target;this.ctx=target.getContext('2d',{alpha:false});this.a=canvas(2,2);this.b=canvas(2,2);this.pixel=canvas(2,2);this.grader=new GradeRenderer();}
  get renderer(){return this.grader.mode;}
  paint(p,t,sources,quality='full'){
    const {ctx}=this,{width:w,height:h}=this.canvas;
    ctx.fillStyle='#080911';ctx.fillRect(0,0,w,h);
    const tracks=new Map(p.tracks.map((tr,i)=>[tr.id,i]));
    const clips=active(p,t).filter(c=>c.kind!=='audio').sort((a,b)=>tracks.get(b.track)-tracks.get(a.track)||a.start-b.start);
    for(const c of clips){
      const source=sources.get(c.id) ?? sources.get(c.media);
      if(!source&&c.kind!=='text')continue;
      if(source&&'readyState' in source&&source.readyState<2)continue;
      const grade=Object.fromEntries(gradeKeys.map(k=>[k,value(c,k,t-c.start)]));
      const graded=hasGrade(grade);
      if(!c.effects.length&&!graded){visual(ctx,c,source,w,h,t,quality);continue;}
      for(const layer of [this.a,this.b])if(layer.width!==w||layer.height!==h){layer.width=w;layer.height=h;}
      let a=this.a,b=this.b;
      const initial=a.getContext('2d');
      initial.clearRect(0,0,w,h);
      visual(initial,{...c,effects:[],blend:'source-over'},source,w,h,t,quality);
      if(graded){this.grader.apply(a,b,grade);[a,b]=[b,a];}
      for(const fx of c.effects){
        const amt=clamp(fx.amount*value(c,'intensity',t-c.start),0,4);
        if(amt===0)continue;
        const to=b.getContext('2d');
        to.clearRect(0,0,w,h);to.save();
        if(fx.name==='mirror'){to.translate(w,0);to.scale(-1,1);to.drawImage(a,0,0);}
        else if(fx.name==='shake'){to.drawImage(a,Math.sin(t*82)*w*.009*amt,Math.cos(t*71)*h*.012*amt);}
        else if(fx.name==='pixel'){
          this.pixel.width=Math.max(8,Math.round(w/(1+amt*18)));this.pixel.height=Math.max(8,Math.round(h/(1+amt*18)));
          this.pixel.getContext('2d').drawImage(a,0,0,this.pixel.width,this.pixel.height);
          to.imageSmoothingEnabled=false;to.drawImage(this.pixel,0,0,w,h);
        } else if(fx.name==='wave'){
          for(let y=0;y<h;y+=8)to.drawImage(a,0,y,w,Math.min(8,h-y),Math.sin(y*.08+t*14)*w*.017*amt,y,w,Math.min(8,h-y));
        } else {
          to.drawImage(a,0,0);
          if(fx.name==='glow'&&quality!=='low'){to.globalCompositeOperation='screen';to.globalAlpha=clamp(amt*.48,0,1);to.filter='blur('+Math.max(1,h*.012*amt)+'px) saturate(1.7)';to.drawImage(a,0,0);}
          else if(fx.name==='rgb'){
            to.globalCompositeOperation='screen';to.globalAlpha=clamp(amt*.37,0,.7);
            to.filter='saturate(2) hue-rotate(70deg)';to.drawImage(a,-amt*w*.009,0);
            to.filter='saturate(2) hue-rotate(285deg)';to.drawImage(a,amt*w*.009,0);
          } else {
            // Decorate only the clip's non-transparent pixels.
            to.globalCompositeOperation='source-atop';to.translate(w/2,h/2);
            overlay(to,{...fx,amount:amt},w,h,t);
          }
        }
        to.restore();[a,b]=[b,a];
      }
      ctx.save();ctx.globalCompositeOperation=c.blend;ctx.drawImage(a,0,0);ctx.restore();
    }
  }
}
