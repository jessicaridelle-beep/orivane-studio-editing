export async function collectNexus(response,onProgress=()=>{}){
  if(!response.headers.get('content-type')?.includes('text/event-stream')||!response.body){
    const body=await response.json().catch(()=>({}));
    return {status:response.status,body};
  }
  const reader=response.body.getReader(), decoder=new TextDecoder();
  let buffer='',reply='',model,finished=false,error=null;
  function consume(line){
    if(!line.startsWith('data:'))return;
    const value=line.slice(5).trim();
    if(value==='[DONE]'){finished=true;return;}
    if(!value)return;
    const packet=JSON.parse(value);
    if(packet.orivaneEvent==='error'){
      error={status:[401,403,429,500,502,503,504].includes(packet.status)?packet.status:502,
        body:{code:packet.code,error:packet.message}};
    }
    if(packet.orivaneEvent==='done'||packet.choices?.some(c=>c.finish_reason==='stop'))finished=true;
    if(packet.orivaneEvent==='answer'||packet.orivaneEvent==='answer-started')onProgress('Responding');
    if(typeof packet.model==='string')model=packet.model;
    const valueText=packet.choices?.[0]?.delta?.content??packet.response??packet.token;
    if(typeof valueText==='string'&&valueText){
      if(!reply)onProgress('Receiving response');
      reply+=valueText;
      if(reply.length>60_000)throw Error('The model response exceeded its size limit.');
    }
  }
  try{
    while(!error){
      const part=await reader.read();
      if(part.done)break;
      buffer+=decoder.decode(part.value,{stream:true});
      const lines=buffer.split(/\r?\n/);buffer=lines.pop();
      for(const line of lines)consume(line);
      if(buffer.length>140_000)throw Error('The model stream exceeded its packet limit.');
    }
    if(!error){buffer+=decoder.decode();if(buffer.trim())consume(buffer);}
    if(error)return error;
    if(!finished||!reply.trim())return {status:502,body:{code:'empty_stream',error:'ORIVANE returned an incomplete response. Retry or use local tools.'}};
    return {status:200,body:{reply,model}};
  }finally{await reader.cancel().catch(()=>{});reader.releaseLock();}
}
