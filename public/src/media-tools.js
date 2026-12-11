// WAV encoding is shared by the local sound designer and the audio extraction worker.
export function encodeWav(channels,rate=16000){
  const size=Math.min(...channels.map(c=>c.length)), bytes=new ArrayBuffer(44+size*channels.length*2), view=new DataView(bytes);
  const str=(at,s)=>{for(let i=0;i<s.length;i++)view.setUint8(at+i,s.charCodeAt(i));};
  str(0,'RIFF');view.setUint32(4,bytes.byteLength-8,true);str(8,'WAVE');str(12,'fmt ');view.setUint32(16,16,true);
  view.setUint16(20,1,true);view.setUint16(22,channels.length,true);view.setUint32(24,rate,true);view.setUint32(28,rate*channels.length*2,true);
  view.setUint16(32,channels.length*2,true);view.setUint16(34,16,true);str(36,'data');view.setUint32(40,bytes.byteLength-44,true);
  for(let i=0;i<size;i++)for(let c=0;c<channels.length;c++)view.setInt16(44+(i*channels.length+c)*2,Math.round(Math.max(-1,Math.min(1,channels[c][i]))*32767),true);
  return new Blob([bytes],{type:'audio/wav'});
}
export function monoResample(channels,fromRate,toRate=16000){
  const size=Math.floor(channels[0].length*toRate/fromRate),out=new Float32Array(size);
  // Box averaging for downsampling, linear interpolation when upsampling.
  for(let i=0;i<size;i++){
    const a=i*fromRate/toRate,b=(i+1)*fromRate/toRate;
    let value=0,n=0;
    for(let j=Math.floor(a);j<Math.ceil(b);j++){
      const weight=Math.max(0,Math.min(b,j+1)-Math.max(a,j));
      value+=weight*channels.reduce((s,c)=>s+(c[j]??0),0)/channels.length;n+=weight;
    }
    out[i]=value/Math.max(1e-6,n);
  }
  return out;
}
export const soundPresets=['whoosh','impact','glitch','rise','chime'];
export function designSound(kind,duration=1,rate=24000){
  if(!soundPresets.includes(kind)||!Number.isFinite(duration)||duration<.15||duration>8)throw Error('Choose a sound preset from 0.15–8 seconds.');
  const out=new Float32Array(Math.round(duration*rate));let seed=57271,phase=0,low=0;
  for(let i=0;i<out.length;i++){
    const t=i/rate,u=t/duration,fade=Math.min(1,u*65,(1-u)*65);seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    const noise=seed/2147483648-1;low+=.055*(noise-low);
    let value;
    if(kind==='whoosh')value=(noise-low)*Math.sin(Math.PI*u)**1.6*.55;
    if(kind==='impact'){phase+=2*Math.PI*(42+140*Math.exp(-t*10))/rate;value=(Math.sin(phase)*.76+noise*.23)*Math.exp(-u*7);}
    if(kind==='glitch'){phase+=2*Math.PI*(180+Math.floor(u*18)%7*133)/rate;value=(Math.sin(phase)*.4+noise*.33)*(Math.sin(u*70)>0?1:.15);}
    if(kind==='rise'){phase+=2*Math.PI*(150+u*u*1250)/rate;value=(Math.sin(phase)*.61+noise*.14)*u;}
    if(kind==='chime')value=(Math.sin(t*2*Math.PI*660)+.37*Math.sin(t*2*Math.PI*990)+.18*Math.sin(t*2*Math.PI*1320))*.45*Math.exp(-u*4);
    out[i]=Math.max(-.92,Math.min(.92,value*fade));
  }
  return encodeWav([out],rate);
}
