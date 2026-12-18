// Colour, on the graphics chip: the same recipe draws the live picture and the finished photo.
const ZERO = { ev: 0, con: 0, sat: 0, warm: 0, sh: 0, hi: 0, fade: 0, grain: 0, vig: 0, dark: [0, 0, 0], bright: [0, 0, 0] };
export const LOOKS = {
  asl: {},
  registon: { warm: 0.42, con: 0.22, sat: 0.14, vig: 0.22, dark: [-0.01, 0.015, 0.05], bright: [0.05, 0.025, -0.03] },
  ipak: { ev: 0.18, con: -0.2, sat: -0.12, fade: 0.6, warm: 0.08, bright: [0.03, 0.0, 0.02] },
  choy: { warm: 0.34, sat: -0.28, con: 0.18, fade: 0.4, grain: 0.35, dark: [0.04, 0.018, 0] },
  kech: { warm: -0.32, con: 0.28, sat: 0.06, vig: 0.32, dark: [-0.015, 0.03, 0.06], bright: [0.05, 0.015, -0.03] },
  bozor: { sat: 0.36, con: 0.24, sh: 0.25, warm: 0.06 },
  oqqora: { sat: -1, con: 0.4, grain: 0.45, vig: 0.28 },
};
const KEYS = ['ev', 'con', 'sat', 'warm', 'sh', 'hi', 'fade', 'grain', 'vig'];
/** A look at some strength, plus the person's own changes. */
export function recipe(edit) {
  const look = { ...ZERO, ...LOOKS[edit.look] }, k = edit.strength ?? 1, out = {};
  for (const key of KEYS) out[key] = look[key] * k + (edit[key] ?? 0);
  out.sat = Math.max(out.sat, -1); out.fade = Math.max(out.fade, 0); out.grain = Math.max(out.grain, 0);
  out.dark = look.dark.map(v => v * k); out.bright = look.bright.map(v => v * k);
  return out;
}

const VERT = 'attribute vec2 a;varying vec2 p;void main(){p=vec2(a.x,1.-a.y);gl_Position=vec4(a*2.-1.,0.,1.);}';
const FRAG = `precision highp float;varying vec2 p;uniform sampler2D t;uniform vec2 o,ux,uy;uniform float ratio,ev,con,sat,warm,sh,hi,fade,grain,vig,seed;uniform vec3 dark,bright;
float rnd(vec2 q){vec3 r=fract(vec3(q.xyx)*.1031);r+=dot(r,r.yzx+33.33);return fract((r.x+r.y)*r.z);}
void main(){
 vec3 c=texture2D(t,o+p.x*ux+p.y*uy).rgb;
 vec3 l=pow(c,vec3(2.2))*exp2(ev)*vec3(1.+.3*warm,1.+.04*warm,1.-.32*warm);
 vec3 soft=mix(l,.7+.3*(1.-exp(-(l-.7)/.3)),step(.7,l));
 c=pow(clamp(mix(l,soft,clamp(max(ev,abs(warm))*4.,0.,1.)),0.,1.),vec3(1./2.2));
 float y=dot(c,vec3(.299,.587,.114));
 c+=c*sh*1.1*(1.-y)*(1.-y); c+=hi*.55*y*y*(1.-y*.55)*c;
 c=clamp(c,0.,1.);
 c=con>0.?mix(c,c*c*(3.-2.*c),con):mix(c,.5+(c-.5)*.55,-con);
 y=dot(c,vec3(.299,.587,.114));
 c=mix(vec3(y),c,1.+sat);
 c+=dark*(1.-y)*(1.-y)+bright*y*y;
 c=c*(1.-.16*fade)+.1*fade;
 vec2 d=p-.5; c*=1.-vig*.6*smoothstep(.35,1.05,length(d)*1.414);
 vec2 cell=floor(vec2(p.x*min(ratio,1.),p.y/max(ratio,1.))*1100.);
 float n=rnd(cell+seed)+rnd(cell+seed+71.7)-1.;
 c+=n*grain*.17*(1.-.55*y);
 gl_FragColor=vec4(clamp(c,0.,1.),1.);
}`;

export class Darkroom {
  constructor(canvas = document.createElement('canvas')) {
    this.canvas = canvas;
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.gl = null; });
    canvas.addEventListener('webglcontextrestored', () => this.setUp());
    this.setUp();
  }
  setUp() {
    const gl = this.canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error('no webgl');
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, FRAG]]) {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog); gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(prog, 'a'); gl.enableVertexAttribArray(a); gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    this.u = new Proxy({}, { get: (o, k) => o[k] ??= gl.getUniformLocation(prog, k) });
    this.gl = gl; this.limit = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  }
  load(source) { const gl = this.gl; if (gl) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, source); }
  /** c: part of the source to show, in source pixels. sw, sh: source size. r: from recipe(). */
  draw(c, sw, sh, W, H, r, seed = 0) {
    const gl = this.gl, u = this.u; if (!gl) return;
    if (this.canvas.width !== W || this.canvas.height !== H) { this.canvas.width = W; this.canvas.height = H; }
    gl.viewport(0, 0, W, H);
    gl.uniform2f(u.o, c.x / sw, c.y / sh); gl.uniform2f(u.ux, c.w / sw, 0); gl.uniform2f(u.uy, 0, c.h / sh);
    gl.uniform1f(u.ratio, W / H); gl.uniform1f(u.seed, seed);
    for (const k of KEYS) gl.uniform1f(u[k], r[k]);
    gl.uniform3fv(u.dark, r.dark); gl.uniform3fv(u.bright, r.bright);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
  }
}

// ---------- the finished photo: crop, colour, border ----------
export const RATIOS = { '3:4': 3 / 4, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16 };
let lab = null;
/** img: the untouched photo. Returns a canvas whose longer side is at most `long`. */
export function develop(img, edit, long = Infinity, plain = false) {
  lab ??= new Darkroom();
  if (!lab.gl) lab = new Darkroom();
  const iw = img.width, ih = img.height, e = plain ? { look: 'asl' } : edit;
  let w = iw, h = ih;
  if (edit.ratio) {                                          // sideways photos get the sideways shape
    const want = iw > ih ? 1 / RATIOS[edit.ratio] : RATIOS[edit.ratio];
    if (w / h > want) w = h * want; else h = w / want;
  }
  const c = { x: (iw - w) * (edit.cx ?? 0.5), y: (ih - h) * (edit.cy ?? 0.5), w, h };
  const k = Math.min(1, long / Math.max(w, h), lab.limit / Math.max(w, h)), W = Math.round(w * k), H = Math.round(h * k);
  if (lab.img !== img) { lab.load(img); lab.img = img; }
  lab.draw(c, iw, ih, W, H, recipe(e), 3);
  const out = document.createElement('canvas'), x = out.getContext('2d');
  const b = plain ? null : edit.border, m = b ? Math.round(Math.min(W, H) * 0.055) : 0, foot = b === 'paper' ? m * 3 : m;
  out.width = W + 2 * m; out.height = H + m + foot;
  if (b) { x.fillStyle = { white: '#fff', black: '#0b0b0b', paper: '#f6f3ea' }[b]; x.fillRect(0, 0, out.width, out.height); }
  x.drawImage(lab.canvas, m, m);
  return out;
}
