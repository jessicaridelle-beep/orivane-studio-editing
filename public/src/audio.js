import { available, clamp, sourceTime, volumeAt } from './model.js';
export const sampleRate=48000;
export function mixBlock(p, sources, startFrame, frames, filters=new Map()){
  const data=new Float32Array(frames*2);
  const from=startFrame/sampleRate,to=(startFrame+frames)/sampleRate;
  const trackMap=new Map(p.tracks.map(t=>[t.id,t]));
  for(const c of p.clips){
    const tr=trackMap.get(c.track), src=sources.get(c.media);
    if((c.kind!=='audio'&&c.kind!=='video')||!src||c.muted||tr?.hidden||tr?.muted||c.start>=to||c.start+c.duration<=from||c.freeze)continue;
    let state=filters.get(c.id);
    if(!state){state=[0,0];filters.set(c.id,state);}
    const l=src.channels[0],r=src.channels[1]??l;
    const factor=c.normalize?Math.min(3,.8/Math.max(.05,src.peak??1)):1;
    const boost=10**(c.bass/20)-1;
    const first=Math.max(0,Math.ceil(c.start*sampleRate-startFrame-.00001));
    const last=Math.min(frames,Math.ceil((c.start+c.duration)*sampleRate-startFrame-.00001));
    const read=(channel,pos)=>{
      const idx=Math.floor(pos);
      if(idx<0||idx>=channel.length)return 0;
      return channel[idx]+((channel[idx+1]??channel[idx])-channel[idx])*(pos-idx);
    };
    for(let i=first;i<last;i++){
      const t=(startFrame+i)/sampleRate, local=t-c.start;
      const pos=(sourceTime(c,t)-(src.start??0))*src.rate;
      const factorAt=volumeAt(c,local)*factor;
      const echoPos=c.echo && local>=.17 ? (sourceTime(c,t-.17)-(src.start??0))*src.rate : -1;
      for(let ch=0;ch<2;ch++){
        const channel=ch?r:l;
        let v=read(channel,pos);
        state[ch]+=.023*(v-state[ch]);
        v+=state[ch]*boost;
        if(echoPos>=0)v+=read(channel,echoPos)*c.echo;
        data[i+ch*frames]+=v*factorAt;
      }
    }
  }
  for(let i=0;i<data.length;i++)data[i]=clamp(data[i],-1,1);
  return data;
}

export function analyzeAudio(channel,rate,bins=240){
  const peaks=new Float32Array(bins);
  const steps=Math.max(1,Math.floor(channel.length/bins));
  for(let i=0;i<bins;i++){
    let max=0;
    for(let j=i*steps;j<Math.min(channel.length,(i+1)*steps);j+=4)max=Math.max(max,Math.abs(channel[j]));
    peaks[i]=max;
  }
  const beats=[], window=Math.max(1,Math.round(rate*.023));
  let prev=0,avg=.02,last=-1;
  for(let i=0;i+window<channel.length;i+=window){
    let energy=0;
    for(let j=i;j<i+window;j+=4)energy+=channel[j]**2;
    energy=Math.sqrt(energy/(window/4));
    const onset=Math.max(0,energy-prev);
    if(onset>Math.max(.025,avg*2.7)&&energy>.045&&i/rate-last>.24){last=i/rate;beats.push(last);}
    avg=avg*.94+onset*.06;
    prev=energy;
  }
  return {peaks:[...peaks],beats};
}

export class PreviewAudio {
  nodes=new Map();
  async context(){
    this.ctx??=new AudioContext();
    if(this.ctx.state==='suspended')await this.ctx.resume();
    return this.ctx;
  }
  attach(c,el){
    if(!this.ctx)return;
    const node=this.ctx.createMediaElementSource(el), gain=this.ctx.createGain(), bass=this.ctx.createBiquadFilter();
    const dry=this.ctx.createGain(), delay=this.ctx.createDelay(), wet=this.ctx.createGain();
    bass.type='lowshelf';bass.frequency.value=180;delay.delayTime.value=.17;
    node.connect(bass).connect(gain);gain.connect(dry).connect(this.output??this.ctx.destination);
    gain.connect(delay).connect(wet).connect(this.output??this.ctx.destination);
    this.nodes.set(c.id,{node,gain,bass,dry,delay,wet});
  }
  remove(id){const nodes=this.nodes.get(id);if(!nodes)return;for(const node of Object.values(nodes))node.disconnect();this.nodes.delete(id);}
  tick(p,c,el,t){
    const track=available(p,c), node=this.nodes.get(c.id);
    const scalar=track?.muted||track?.hidden||c.reverse||c.freeze?0:volumeAt(c,t-c.start);
    if(node){node.gain.gain.value=scalar*(c.normalize?1.35:1);node.bass.gain.value=c.bass;node.wet.gain.value=c.echo;}
    else el.volume=clamp(scalar,0,1);
    el.muted=scalar===0;
  }
}
