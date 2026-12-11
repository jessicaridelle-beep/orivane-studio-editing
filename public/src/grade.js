// An isolated WebGL2 grading pass. Canvas 2D remains the compositor and fallback.
export const neutralGrade={temperature:0,tint:0,exposure:0,gamma:1,lift:0,gain:1};
export const gradeKeys=Object.keys(neutralGrade);
const clamp=x=>Math.max(0,Math.min(1,x));
export function gradePixel(rgb,g){
  const scale=2**g.exposure;
  const balance=[1+g.temperature*.28+g.tint*.12,1-g.tint*.22,1-g.temperature*.28+g.tint*.12];
  return rgb.map((v,i)=>clamp(Math.pow(Math.max(0,v*scale*balance[i]+g.lift),1/g.gamma)*g.gain));
}
export const hasGrade=g=>gradeKeys.some(k=>Math.abs(g[k]-neutralGrade[k])>.00001);
const vertex=`#version 300 es
in vec2 position;out vec2 uv;
void main(){gl_Position=vec4(position,0.,1.);uv=vec2((position.x+1.)*.5,(1.-position.y)*.5);}`;
const fragment=`#version 300 es
precision highp float;in vec2 uv;out vec4 result;uniform sampler2D img;
uniform float temperature,tint,exposure,gamma,lift,gain;
void main(){vec4 c=texture(img,uv);vec3 b=vec3(1.+temperature*.28+tint*.12,1.-tint*.22,1.-temperature*.28+tint*.12);
vec3 graded=pow(max(vec3(0.),c.rgb*exp2(exposure)*b+lift),vec3(1./gamma))*gain;
result=vec4(clamp(graded,0.,1.),c.a);}`;
function surface(w,h){return typeof OffscreenCanvas==='undefined'?Object.assign(document.createElement('canvas'),{width:w,height:h}):new OffscreenCanvas(w,h);}
function shader(gl,type,code){const s=gl.createShader(type);gl.shaderSource(s,code);gl.compileShader(s);if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)){const message=gl.getShaderInfoLog(s);gl.deleteShader(s);throw Error(message);}return s;}
export class GradeRenderer{
  constructor(){this.mode='Canvas 2D';this.disabled=false;}
  initialize(){
    if(this.gl||this.disabled)return;
    try{
      const canvas=surface(2,2),gl=canvas.getContext('webgl2',{alpha:true,premultipliedAlpha:false,preserveDrawingBuffer:true});
      if(!gl)throw Error('WebGL2 unavailable');
      const p=gl.createProgram(),vs=shader(gl,gl.VERTEX_SHADER,vertex),fs=shader(gl,gl.FRAGMENT_SHADER,fragment);
      gl.attachShader(p,vs);gl.attachShader(p,fs);gl.linkProgram(p);gl.deleteShader(vs);gl.deleteShader(fs);
      if(!gl.getProgramParameter(p,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(p));
      gl.useProgram(p);const buffer=gl.createBuffer();gl.bindBuffer(gl.ARRAY_BUFFER,buffer);gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,1,-1,-1,1,1,1]),gl.STATIC_DRAW);
      const a=gl.getAttribLocation(p,'position');gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
      const tex=gl.createTexture();gl.bindTexture(gl.TEXTURE_2D,tex);
      for(const [k,v] of [[gl.TEXTURE_WRAP_S,gl.CLAMP_TO_EDGE],[gl.TEXTURE_WRAP_T,gl.CLAMP_TO_EDGE],[gl.TEXTURE_MIN_FILTER,gl.NEAREST],[gl.TEXTURE_MAG_FILTER,gl.NEAREST]])gl.texParameteri(gl.TEXTURE_2D,k,v);
      gl.uniform1i(gl.getUniformLocation(p,'img'),0);
      this.gl=gl;this.canvas=canvas;this.uniforms=Object.fromEntries(gradeKeys.map(k=>[k,gl.getUniformLocation(p,k)]));
      this.mode='WebGL2 grade';
    }catch{this.disabled=true;}
  }
  apply(source,output,g){
    this.initialize();const {width:w,height:h}=source;const ctx=output.getContext('2d');
    if(this.gl&&!this.gl.isContextLost())try{
      const gl=this.gl;if(this.canvas.width!==w||this.canvas.height!==h){this.canvas.width=w;this.canvas.height=h;}
      gl.viewport(0,0,w,h);gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,false);gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,source);
      for(const k of gradeKeys)gl.uniform1f(this.uniforms[k],g[k]);
      gl.drawArrays(gl.TRIANGLE_STRIP,0,4);
      if(gl.getError()!==gl.NO_ERROR)throw Error('GPU grading failed.');
      ctx.clearRect(0,0,w,h);ctx.drawImage(this.canvas,0,0);return;
    }catch{this.disabled=true;this.gl=null;}
    this.mode='Canvas 2D grade';
    const pixels=source.getContext('2d').getImageData(0,0,w,h),d=pixels.data;
    // Per-channel lookup tables eliminate per-pixel exponentiation in the fallback.
    const tables=Array.from({length:3},(_,c)=>Uint8ClampedArray.from({length:256},(_,v)=>gradePixel([v/255,v/255,v/255],g)[c]*255));
    for(let i=0;i<d.length;i+=4){if(!d[i+3])continue;for(let c=0;c<3;c++)d[i+c]=tables[c][d[i+c]];}
    ctx.putImageData(pixels,0,0);
  }
}
