"use client";

import { useEffect, useRef, useState } from "react";
import { useFrame, useReducedMotion } from "@/lib/motion";

/*
 * A 24 second film drawn by the visitor's GPU (no video file): four shots of one loan. Shot 1 a stock token among others in a
 * pool, shot 2 one of them passes a ring and comes out with no thread behind it, shot 3 it rests on the lending market while
 * dollars rise, shot 4 the way back. Distance-field rendering at reduced resolution; it lowers the resolution further by itself
 * when frames take long, and stops when it is off screen.
 */
const LENGTH = 24;
const SHOT = LENGTH / 4;
const LINES = [
  "A stock token goes into a pool with everyone else's.",
  "It leaves to a one-time address. The pool does not say whose it was.",
  "That address borrows USDG on Morpho Blue. Anyone can see the position.",
  "Repay from the pool, and the collateral goes back to your private balance.",
];

const FRAG = `precision highp float;
uniform vec2 R; uniform float T;
#define S(a,b,x) smoothstep(a,b,x)
mat2 r2(float a){float c=cos(a),s=sin(a);return mat2(c,-s,s,c);}
float h1(float n){return fract(sin(n)*43758.5453);}
float h3(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
float ns(vec3 x){vec3 i=floor(x),f=fract(x);f=f*f*(3.-2.*f);
 return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
 mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}
float cyl(vec3 p,float r,float h){vec2 d=abs(vec2(length(p.xz),p.y))-vec2(r,h);return min(max(d.x,d.y),0.)+length(max(d,0.))-.012;}
float coin(vec3 p){float d=cyl(p,.5,.045);float rim=abs(length(p.xz)-.41)-.012;
 return max(d,-max(rim,-(abs(p.y)-.048)))+ .0;}
float box(vec3 p,vec3 b,float r){vec3 q=abs(p)-b;return length(max(q,0.))+min(max(q.x,max(q.y,q.z)),0.)-r;}
float shot; float st; float lead=0.;
vec2 u2(vec2 a,vec2 b){return a.x<b.x?a:b;}
vec2 map(vec3 p){
 vec2 d=vec2(1e3,0.);
 if(shot<.5){ // pool of coins on a dark liquid floor
  d=vec2(p.y+.62+.03*sin(p.x*3.+T*1.3)*sin(p.z*2.6-T),1.);
  for(int i=0;i<9;i++){float f=float(i);vec3 q=p-vec3(sin(f*2.4)*(.55+.17*f),-.42+.10*sin(T*.9+f*1.7)+f*.012,cos(f*2.4)*(.5+.15*f)-.4);
   q.xz*=r2(f);q.yz*=r2(.35*sin(T*.5+f));q.xy*=r2(.3*cos(T*.43+f*2.));d=u2(d,vec2(coin(q),f<.5?3.:2.));}
  vec3 q=p-vec3(.0,mix(2.1,-.36,S(0.,4.2,st)),.35);q.yz*=r2(1.2*(1.-S(1.,4.4,st))+.12*sin(T));q.xy*=r2(.25*sin(T*.7));d=u2(d,vec2(coin(q),3.));
 } else if(shot<1.5){ // ring
  vec3 q=p;q.xy*=r2(.1);float t=length(vec2(length(q.yz)-.95,q.x))-.075;d=vec2(t,4.);
  t=length(vec2(length(q.yz)-1.16,q.x-.02))-.014;d=u2(d,vec2(t,5.));
  float x=mix(-2.6,2.3,S(.2,5.4,st));vec3 c=p-vec3(x,.04*sin(T*1.5),0.);c.xy*=r2(1.5708);c.xz*=r2(T*.8);c.yz*=r2(.22);d=u2(d,vec2(coin(c),x<.0?3.:2.));
  if(p.x<min(x-.06,0.)){float l=length(p.yz-vec2(.04*sin(T*1.5)*S(-2.6,0.,p.x),.0))-.012;d=u2(d,vec2(l,5.));}
 } else if(shot<2.5){ // market: plinths
  d=vec2(p.y+.9,1.);vec2 id=floor(p.xz/1.1+.5);vec2 g=p.xz-id*1.1;float hh=-.75+.5*h1(dot(id,vec2(7.3,3.1)))+.06*sin(T+id.x);
  if(abs(id.x)+abs(id.y)<.5)hh=-.2;
  d=u2(d,vec2(box(vec3(g.x,p.y-hh+1.2,g.y),vec3(.42,1.2,.42),.03)*.8,6.));
  // Neighbours differ in height: never step past the next column, or past the top of the tallest one.
  if(lead>.5)d.x=min(d.x,max(p.y+.12,.58-max(abs(g.x),abs(g.y))));
  vec3 q=p-vec3(0.,mix(1.6,-.07,S(0.,1.6,st)),0.);q.xz*=r2(T*.4);d=u2(d,vec2(coin(q),3.));
  for(int i=0;i<3;i++){float f=float(i);float a=S(1.8+f*.7,4.2+f*.7,st);vec3 c=p-vec3(.0,.03+a*(1.02-.33*f),.0);c.xz*=r2(-T*.6+f);float s=mix(.52,.78,a);if(a>.01)d=u2(d,vec2(coin(c/s)*s,7.));}
 } else { // back through the opening of a round door
  vec3 q=p-vec3(0.,0.,.7);float r=length(q.xy);float wall=max(abs(q.z)-.2,.98-r);d=vec2(wall*.8,6.);
  d=u2(d,vec2(length(vec2(r-.98,q.z+.2))-.045,4.));
  float k=S(.3,5.,st);vec3 c=p-vec3(.0,.0,mix(-1.7,2.6,k));c.yz*=r2(1.5708+.25*sin(T));c.xz*=r2(T);d=u2(d,vec2(coin(c),3.));
  vec3 b=q-vec3(0.,0.,1.2);b.xy*=r2(T*.15);float a=atan(b.y,b.x);float sec=6.2831/8.;a=mod(a+sec*.5,sec)-sec*.5;b.xy=length(b.xy)*vec2(cos(a),sin(a));
  d=u2(d,vec2(box(b-vec3(1.45,0.,0.),vec3(.22,.05,.5),.02),6.));
 }
 return d;}
vec3 nor(vec3 p){vec2 e=vec2(.0015,0.);return normalize(vec3(map(p+e.xyy).x-map(p-e.xyy).x,map(p+e.yxy).x-map(p-e.yxy).x,map(p+e.yyx).x-map(p-e.yyx).x));}
vec3 env(vec3 d,vec3 ka,vec3 kb){ // soft boxes
 float a=S(.55,.95,dot(d,normalize(vec3(-.6,.75,-.4))));float b=S(.75,.98,dot(d,normalize(vec3(.9,.25,.2))));float c=S(.0,1.,d.y*.5+.5);
 return ka*a*2.4+kb*b*2.+mix(vec3(.012),ka*.16,c);}
void main(){
 vec2 uv=(gl_FragCoord.xy*2.-R)/R.y;
 float tt=mod(T,24.);shot=floor(tt/6.);st=tt-shot*6.;float k=st/6.;
 vec3 ro,ta;vec3 ka,kb,bg;
 if(shot<.5){ro=vec3(1.6*sin(.5+k*.35),1.25-.35*k,-2.5+.4*k);ta=vec3(0.,-.35,.1);ka=vec3(1.,.72,.36);kb=vec3(.9,.42,.16);bg=vec3(.10,.055,.022);}
 else if(shot<1.5){ro=vec3(.75-1.1*k,.45,-2.9+.25*k);ta=vec3(0.,0.,0.);ka=vec3(.42,.72,1.);kb=vec3(.16,.3,.9);bg=vec3(.012,.035,.075);}
 else if(shot<2.5){ro=vec3(2.1*cos(.9+k*.4),1.35,-2.1*sin(.9+k*.4));ta=vec3(0.,.1,0.);ka=vec3(.46,.95,.82);kb=vec3(.95,.8,.5);bg=vec3(.012,.05,.046);}
 else {ro=vec3(.5-.5*k,.18,-2.5+.7*k);ta=vec3(0.,0.,.7);ka=vec3(1.,.82,.62);kb=vec3(.3,.45,.8);bg=vec3(.035,.03,.04);}
 vec3 f=normalize(ta-ro),r=normalize(cross(vec3(0,1,0),f)),u=cross(f,r);vec3 rd=normalize(f*1.75+uv.x*r+uv.y*u);
 float t=0.;vec2 m=vec2(0.);bool hit=false;
 lead=1.;for(int i=0;i<110;i++){m=map(ro+rd*t);if(m.x<.0012*t){hit=true;break;}t+=m.x*.9;if(t>9.)break;}lead=0.;
 vec3 haze=bg*(1.1-.35*length(uv))+ka*.05*S(1.6,0.,length(uv-vec2(-.7,.8)));vec3 col=haze;
 if(hit){vec3 p=ro+rd*t,n=nor(p);float id=m.y;
  if(id>1.5&&id<3.5||id>6.5){n=normalize(n+.05*(vec3(ns(p*38.),ns(p*38.+9.),ns(p*38.+21.))-.5));}
  vec3 l=normalize(vec3(-.6,.85,-.45));float sh=1.;float q=.03;for(int i=0;i<18;i++){float h=map(p+n*.01+l*q).x;sh=min(sh,9.*h/q);q+=clamp(h,.03,.25);if(h<.001||q>3.)break;}sh=clamp(sh,0.,1.);
  float ao=clamp(map(p+n*.16).x/.16,0.,1.)*.6+.4;
  vec3 base=id<1.5?vec3(.05):id<2.5?vec3(.62,.6,.58):id<3.5?vec3(.95,.66,.28):id<4.5?vec3(.75):id<5.5?vec3(1.):id<6.5?vec3(.16):vec3(.45,.72,.95);
  float met=id<1.5?.55:id>5.5&&id<6.5?.25:.92;
  vec3 rf=reflect(rd,n);float fr=pow(1.-max(dot(-rd,n),0.),5.);
  vec3 spec=env(rf,ka,kb)*mix(vec3(.05+fr*.5),base+fr*.4,met);
  vec3 dif=base*(1.-met*.8)*(ka*max(dot(n,l),0.)*sh*1.5+bg*2.);
  col=(spec*(.45+.55*sh)+dif)*ao;
  if(id>4.5&&id<5.5)col=ka*1.6;
  col=mix(haze,col,exp(-t*t*.022));
 }
 float cut=S(0.,.28,st)*S(6.,5.72,st);col*=cut;
 col*=2.1;col=col/(1.+col*.62);col=pow(max(col,0.),vec3(.4545));col*=1.-.18*dot(uv*.6,uv*.6);
 col+=(h3(vec3(gl_FragCoord.xy,fract(T)))-.5)*.028;
 gl_FragColor=vec4(col,1.);}`;

type GL = { gl: WebGLRenderingContext; size: WebGLUniformLocation; time: WebGLUniformLocation };

function boot(canvas: HTMLCanvasElement): GL | null {
  const gl = canvas.getContext("webgl", { antialias: false, alpha: false, powerPreference: "high-performance", failIfMajorPerformanceCaveat: true });
  if (!gl) return null;
  const make = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? "shader");
    return s;
  };
  try {
    const p = gl.createProgram()!;
    gl.attachShader(p, make(gl.VERTEX_SHADER, "attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}"));
    gl.attachShader(p, make(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    gl.useProgram(p);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.bindAttribLocation(p, 0, "a");
    gl.vertexAttribPointer(gl.getAttribLocation(p, "a"), 2, gl.FLOAT, false, 0, 0);
    return { gl, size: gl.getUniformLocation(p, "R")!, time: gl.getUniformLocation(p, "T")! };
  } catch (e) {
    console.warn("Scene shader:", e);
    return null;
  }
}

export function Scene() {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const bar = useRef<HTMLInputElement>(null);
  const G = useRef<GL | null>(null);
  const time = useRef(1.6);
  const scale = useRef(0.75);
  const slow = useRef(0);
  const reduced = useReducedMotion();
  const [paused, setPaused] = useState<boolean | null>(null);
  const stopped = paused ?? reduced;
  const [ready, setReady] = useState(false);
  const [line, setLine] = useState(0);

  const paint = () => {
    const c = canvas.current;
    const g = G.current;
    if (!c || !g || g.gl.isContextLost()) return;
    const k = scale.current * Math.min(1.5, window.devicePixelRatio || 1);
    const w = Math.max(2, Math.round(c.clientWidth * k));
    const h = Math.max(2, Math.round(c.clientHeight * k));
    if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    g.gl.viewport(0, 0, w, h);
    g.gl.uniform2f(g.size, w, h);
    g.gl.uniform1f(g.time, time.current);
    g.gl.drawArrays(g.gl.TRIANGLES, 0, 3);
    const p = (time.current % LENGTH) / LENGTH;
    if (bar.current) {
      if (document.activeElement !== bar.current || !stopped) bar.current.value = String(Math.round(p * 1000));
      bar.current.style.setProperty("--p", `${p * 100}%`);
    }
    const now = Math.floor((time.current % LENGTH) / SHOT);
    if (now !== line) setLine(now);
  };
  const draw = useRef(paint);
  useEffect(() => {
    draw.current = paint;
  });

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    // Start the GPU program only when the scene is close, so it never delays the first paint.
    const io = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        io.disconnect();
        G.current = boot(c);
        if (G.current) {
          draw.current();
          setReady(true);
        }
      },
      { rootMargin: "200px" },
    );
    io.observe(c);
    return () => io.disconnect();
  }, []);

  useFrame(
    box,
    (_, dt) => {
      if (!ready || stopped) return;
      time.current += dt;
      if (dt > 0.03) slow.current++;
      else slow.current = Math.max(0, slow.current - 0.5);
      if (slow.current > 24 && scale.current > 0.3) {
        scale.current *= 0.75;
        slow.current = 0;
      }
      draw.current();
    },
    1.6,
    ready && !stopped,
  );

  return (
    <div className="wrap">
      <div ref={box} className="shot scene" data-paused={stopped} data-ready={ready}>
        <img src="/art/scene.webp" alt="" loading="lazy" />
        <canvas ref={canvas} aria-hidden="true" style={{ opacity: ready ? 1 : 0, transition: "opacity .4s var(--ease)" }} />
        <p className="scene-cap">{LINES[line]}</p>
        {ready ? (
          <div className="scene-bar">
            <button type="button" aria-label={stopped ? "Play" : "Pause"} onClick={() => setPaused(!stopped)}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="currentColor" aria-hidden="true">
                {stopped ? <path d="M3 1.500v11l9-5.500z" /> : <path d="M2.500 1.500h3v11h-3zM8.500 1.500h3v11h-3z" />}
              </svg>
            </button>
            <input
              ref={bar}
              type="range"
              min={0}
              max={1000}
              defaultValue={0}
              aria-label="Position in the scene"
              onChange={(e) => {
                time.current = (Number(e.target.value) / 1000) * (LENGTH - 0.01);
                draw.current();
              }}
            />
            <button type="button" aria-label="Full screen" onClick={() => (document.fullscreenElement ? document.exitFullscreen() : box.current?.requestFullscreen?.())?.catch?.(() => {})}>
              <svg width="14" height="14" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="1.500" aria-hidden="true">
                <path d="M1 5V1h4M9 1h4v4M13 9v4H9M5 13H1V9" />
              </svg>
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
