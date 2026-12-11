export function workspaceContext(p,selection,playhead,attachments,workflow,memory,diagnostics,exportSettings){
  const clipFields=({id,track,kind,media,start,duration,offset,rate,reverse,freeze,effects,keys,transition})=>
    ({id,track,kind,media,start,duration,offset,rate,reverse,freeze,effects,keys:Object.fromEntries(Object.entries(keys).map(([k,v])=>[k,v.length])),transition});
  const evidence=attachments.map(({id,mediaId,kind,reference,analysis,notes})=>{
    const scan=analysis?{frames:analysis.frames,seconds:analysis.scannedSeconds,cuts:analysis.cuts?.slice(0,12),moments:analysis.moments?.slice(0,8),
      black:analysis.black?.slice(0,8),light:analysis.light,rgb:analysis.rgb,edge:analysis.edge,rhythm:analysis.rhythm,
      samples:analysis.samples?.slice(0,7),
      audio:analysis.audio?{beats:analysis.audio.beats?.slice(0,32),silent:analysis.audio.silent?.slice(0,10),peaks:analysis.audio.transients?.slice(0,12),rmsDb:analysis.audio.rmsDb,peakDb:analysis.audio.peakDb,clippedFraction:analysis.audio.clippedFraction}:null}:undefined;
    return {id,mediaId,kind,reference,analysis:scan,...(notes?{notes:notes.slice(0,450)}:{})};
  });
  const ordered=[...p.clips].sort((a,b)=>a.id===selection?-1:b.id===selection?1:Math.abs(a.start-playhead)-Math.abs(b.start-playhead));
  return {selection,playhead,workflow,ratio:p.ratio,fps:p.fps,tracks:p.tracks.map(({id,type,hidden,locked,muted})=>({id,type,hidden,locked,muted})),
    timeline:ordered.slice(0,18).map(clipFields),media:p.media.slice(0,50).map(({id,kind,duration})=>({id,kind,duration})),
    beats:p.beats.slice(0,70),evidence,diagnostics,exportSettings,memory:memory||undefined,
    capabilities:{webcodecs:typeof VideoDecoder!=='undefined',webgpu:!!globalThis.navigator?.gpu,renderer:'canvas2d-with-optional-webgl2-grading'}};
}
