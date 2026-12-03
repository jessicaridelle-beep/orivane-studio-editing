const timestamp=s=>{
  const parts=s.trim().replace(',','.').split(':').map(Number);
  if(parts.length<2||parts.length>3||parts.some(n=>!Number.isFinite(n)))return NaN;
  return parts.reduce((a,b)=>a*60+b,0);
};
export function parseSubtitles(text){
  return text.replace(/^\uFEFF|\r/g,'').split(/\n\s*\n/).flatMap(block=>{
    const lines=block.split('\n'),line=lines.findIndex(l=>l.includes('-->'));
    if(line<0)return [];
    const [a,b]=lines[line].split('-->');
    const start=timestamp(a),stop=timestamp(b.trim().split(/\s/)[0]);
    const caption=lines.slice(line+1).join('\n').replace(/<[^>]*>/g,'').trim().slice(0,800);
    return start>=0&&stop>start+.019&&stop<=3600&&caption?[{start,duration:stop-start,text:caption}]:[];
  });
}
function stamp(t){
  const n=Math.round(t*1000), pad=(x,s=2)=>String(x).padStart(s,'0');
  return [pad(Math.floor(n/3_600_000)),pad(Math.floor(n/60000)%60),pad(Math.floor(n/1000)%60)].join(':')+','+pad(n%1000,3);
}
export function formatSubtitles(clips){
  return [...clips].filter(c=>c.kind==='text').sort((a,b)=>a.start-b.start)
    .map((c,i)=>[i+1,stamp(c.start)+' --> '+stamp(c.start+c.duration),c.text].join('\n')).join('\n\n')+'\n';
}
