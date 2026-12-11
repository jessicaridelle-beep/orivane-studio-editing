export function isAssembly(workflow,prompt,hasMedia=false){
  if(workflow==='automatic'||workflow==='director')return true;
  if(workflow!=='assistant'||/^\s*(why|how|what|when|where|analy[sz]e|diagnose)\b/i.test(prompt))return false;
  return /\b(?:make|create|build|assemble|generate|put together|place|arrange|edit)\b.{0,95}\b(?:edit|video|timeline|montage|clips?|footage|movie)\b/i.test(prompt)
    || /\bautomatically (?:edit|cut|assemble)\b/i.test(prompt)
    || hasMedia&&/^(?:make (?:it|this) cinematic|edit (?:this|these|it|them))\b/i.test(prompt.trim());
}

export function excludesMusic(prompt){return /\b(?:no|without) (?:any )?(?:music|soundtrack|beats)\b/i.test(prompt);}

export function wantsMusic(prompt){
  return !excludesMusic(prompt)&&
    /\b(?:music|soundtrack|beat[- ]?sync|sync.{0,20}beats?|on (?:a |the )?beats?)\b/i.test(prompt);
}

export function reuseTurn(turn,prompt){
  return turn?.prompt===prompt&&['failed','awaiting-consent','canceled'].includes(turn.status);
}

export function isAppendOnly(ops){
  const created=new Set();
  for(const op of ops){
    if(['insert','caption','track'].includes(op.type)){
      if(op.ref)created.add(op.ref);
      continue;
    }
    if(!['effect','stack','keyframe','velocity','audio','property','transition','compose','text','timing'].includes(op.type)||!created.has(op.id))return false;
  }
  return ops.some(o=>o.type==='insert'||o.type==='caption');
}
