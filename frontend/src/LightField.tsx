import { useEffect, useRef } from 'react';

export default function LightField() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const gl = canvas.getContext('webgl', { alpha: false, antialias: false });
    if (!gl) return;
    canvas.width = 1000;
    canvas.height = 1000;
    gl.viewport(0, 0, canvas.width, canvas.height);
    const vertex = 'attribute vec2 p; varying vec2 uv; void main(){uv=p*.5+.5;gl_Position=vec4(p,0.,1.);}';
    const fragment = `
      precision mediump float;
      varying vec2 uv; uniform float t; uniform float aspect;
      const vec3 C1=vec3(8.,9.,12.)/255.;
      const vec3 C3=vec3(32.,74.,126.)/255.;
      const vec3 C4=vec3(206.,200.,187.)/255.;
      float lamp(vec2 p,vec2 c,vec2 r){vec2 d=(p-c)/r;return exp(-dot(d,d));}
      void main(){
        vec2 p=uv; float s=t*.12;
        float f=p.x+.08*sin(p.y*7.+s);
        float a=lamp(vec2(f,p.y),vec2(.76+.1*sin(s),.7),vec2(.5,.36));
        float b=lamp(p,vec2(.12,.2+.1*cos(s)),vec2(.5,.5));
        float swirl=a*(.6+.4*sin(f*9.+p.y*6.+s));
        vec3 col=mix(C1,C3,clamp(a*.76+b*.45,0.,1.));
        col=mix(col,C4,smoothstep(.6,.85,swirl)*.55);
        float v=smoothstep(.1,.8,length((p-.5)*vec2(clamp(aspect,.8,1.5),1.)))*.38;
        col=mix(col,C1,v);
        float grain=step(.995,fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453));
        col=mix(col,C4,grain*.06);
        gl_FragColor=vec4(col,1.);
      }`;
    function shader(type: number, code: string) {
      const result = gl!.createShader(type)!;
      gl!.shaderSource(result, code);
      gl!.compileShader(result);
      if (!gl!.getShaderParameter(result, gl!.COMPILE_STATUS)) { gl!.deleteShader(result); return null; }
      return result;
    }
    const vs = shader(gl.VERTEX_SHADER, vertex);
    const fs = shader(gl.FRAGMENT_SHADER, fragment);
    if (!vs || !fs) return;
    const program = gl.createProgram()!;
    gl.attachShader(program, vs); gl.attachShader(program, fs); gl.linkProgram(program);
    gl.deleteShader(vs); gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return;
    gl.useProgram(program);
    const buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const position = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(position); gl.vertexAttribPointer(position, 2, gl.FLOAT, false, 0, 0);
    const time = gl.getUniformLocation(program, 't');
    const aspect = gl.getUniformLocation(program, 'aspect');
    const reduced = matchMedia('(prefers-reduced-motion: reduce)');
    let frame = 0;
    function draw(now: number) {
      frame = 0;
      if (gl!.isContextLost()) return;
      gl!.uniform1f(time, reduced.matches ? 0 : now / 1000);
      gl!.uniform1f(aspect, innerWidth / innerHeight);
      gl!.drawArrays(gl!.TRIANGLES, 0, 3);
      canvas.dataset.ready = 'true';
      if (!document.hidden && !reduced.matches) frame = requestAnimationFrame(draw);
    }
    function refresh() { cancelAnimationFrame(frame); draw(performance.now()); }
    const lost = () => { cancelAnimationFrame(frame); canvas.dataset.ready = 'false'; };
    canvas.addEventListener('webglcontextlost', lost);
    document.addEventListener('visibilitychange', refresh);
    reduced.addEventListener('change', refresh);
    window.addEventListener('resize', refresh);
    refresh();
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener('visibilitychange', refresh);
      reduced.removeEventListener('change', refresh);
      window.removeEventListener('resize', refresh);
      canvas.removeEventListener('webglcontextlost', lost);
      gl.deleteBuffer(buffer); gl.deleteProgram(program);
    };
  }, []);
  return <div className="light-field" aria-hidden="true"><canvas ref={ref} /></div>;
}
