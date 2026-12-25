import { useEffect, useRef } from 'react';
import type { Tone } from '../nav';

type Rgb = [number, number, number];
const COLORS = ['deep', 'body', 'streak', 'glow'] as const;
/** Colours of the artwork from its shadows to its light, and `t`, the place where it is cut out of the pattern. */
const PALETTE: Record<Tone, { t: number; colors: Rgb[] }> = {
  moss: { t: 0, colors: [[0.03, 0.085, 0.04], [0.3, 0.35, 0.06], [0.76, 0.72, 0.22], [0.98, 0.94, 0.79]] },
  violet: { t: 0.3, colors: [[0.05, 0.03, 0.13], [0.29, 0.2, 0.58], [0.72, 0.58, 0.96], [0.96, 0.91, 1]] },
  amber: { t: 0.6, colors: [[0.11, 0.05, 0.015], [0.5, 0.27, 0.04], [0.98, 0.7, 0.24], [1, 0.94, 0.8]] },
  teal: { t: 0.9, colors: [[0.01, 0.075, 0.09], [0.03, 0.36, 0.36], [0.32, 0.85, 0.7], [0.88, 0.99, 0.93]] },
  rose: { t: 1.2, colors: [[0.12, 0.02, 0.07], [0.55, 0.14, 0.29], [0.97, 0.52, 0.55], [1, 0.91, 0.88]] },
  blue: { t: 1.5, colors: [[0.02, 0.05, 0.15], [0.09, 0.27, 0.62], [0.42, 0.7, 0.98], [0.9, 0.96, 1]] },
  ember: { t: 1.8, colors: [[0.11, 0.03, 0.015], [0.55, 0.18, 0.06], [0.99, 0.55, 0.26], [1, 0.92, 0.8]] },
  slate: { t: 2.1, colors: [[0.045, 0.055, 0.075], [0.25, 0.3, 0.37], [0.63, 0.71, 0.78], [0.95, 0.97, 0.98]] },
};

const VERTEX = 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}';
const FRAGMENT = `
precision highp float;
uniform vec2 size;
uniform float px, t, cover;
uniform vec3 deep, body, streak, glow;
const float RIB = 16.;

float hash(vec2 p) { p = fract(p * vec2(123.34, 345.45)); p += dot(p, p + 34.345); return fract(p.x * p.y); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * f * (f * (f * 6. - 15.) + 10.);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
float bump(float v, float at, float width) { v = (v - at) / width; return exp(-v * v); }

// The blurred view behind the glass: sunlit layers with tufts of light, and the sun above them.
vec3 scene(vec2 p, vec2 area, float sunX, float hold) {
  float x = p.x / area.x, y = p.y / area.y;
  float warp = noise(vec2(p.x / 260. + t * 1.7, y * 1.5 + 9.)) - .5;
  float layer = y + warp * .3;
  float bands = noise(vec2(p.x / 560. - t, layer * 5. + t * 2.));
  vec2 slant = vec2(p.x * .94 + p.y * .5, p.y - p.x * .3);
  float tufts = noise(vec2(slant.x / 60. + t * 3., slant.y / 30. + warp * 6.));
  float fine = noise(vec2(slant.x / 26., slant.y / 13. + warp * 9. + 40.));
  float lit = .95 * bump(layer, .5, .2) * smoothstep(.24, .42, x) * (1. - smoothstep(.62, .82, x))
    + .8 * bump(layer, .2, .15) * smoothstep(.5, .68, x) * (1. - smoothstep(.86, 1.05, x))
    + .8 * bump(layer, .86, .13) * smoothstep(.45, .6, x) * (1. - smoothstep(.8, .95, x));
  float grain = smoothstep(.18, .82, tufts * .7 + fine * .3);
  float v = bands * .3 + lit * (.18 + .66 * grain) * (1. - .72 * hold) + grain * (.22 + .06 * hold);
  vec3 col = mix(deep, body, smoothstep(.1, .55, v));
  col = mix(col, streak, smoothstep(.42, 1., v));
  float sun = bump(p.x, sunX, clamp(area.x * .14, 130., 340.)) * bump(y, -.12, .62) * (1. - .9 * hold);
  return mix(col, mix(streak * .82, glow, smoothstep(.05, .8, sun)), 1. - exp(-2.6 * sun * sqrt(sun)));
}

void main() {
  vec2 area = size / px, q = vec2(gl_FragCoord.x, size.y - gl_FragCoord.y) / px;
  // Every rib is a lens that shows a mirrored slice of the view, squeezed together, with a little dispersion.
  float k = q.x / RIB, f = fract(k) - .5, middle = (floor(k) + .5) * RIB;
  float lens = f * (7. + 14. * f * f) * RIB;
  // White text needs calm places. In a header: the left, the bar at the top, the tabs and choices at the bottom.
  float left = 1. - smoothstep(270., 470., q.x);
  float drop = 38. * smoothstep(170., 250., area.y); // A tall header has a greeting above the long name.
  float title = .5 * smoothstep(34. + drop, 82. + drop, q.y) * (1. - smoothstep(620., 860., q.x));
  float bar = .8 * (1. - smoothstep(40., 90., q.y)) * smoothstep(area.x - 620., area.x - 380., q.x);
  float tabs = smoothstep(area.y - 100., area.y - 40., q.y) * (1. - smoothstep(660., 900., q.x));
  float picks = .8 * smoothstep(area.y - 84., area.y - 52., q.y) * smoothstep(area.x - 600., area.x - 440., q.x);
  float hold = max(max(left, title), max(max(bar, picks), tabs));
  // On a full window: the name and the window buttons at the top, the headline in the lower left.
  float ends = (1. - smoothstep(30., 90., q.y)) * max(1. - smoothstep(90., 210., q.x), smoothstep(area.x - 170., area.x - 80., q.x));
  float low = smoothstep(.3, .56, q.y / area.y) * (1. - smoothstep(.46, .62, q.x / area.x));
  hold = mix(hold, max(ends, low), cover);
  vec2 a = vec2(area.x, max(area.y, 210.));
  float sunX = mix(max(area.x * .36, 480.), area.x * .3, cover);
  vec3 col = vec3(
    scene(vec2(middle - lens * .94, q.y), a, sunX, hold).r,
    scene(vec2(middle - lens, q.y), a, sunX, hold).g,
    scene(vec2(middle - lens * 1.06, q.y), a, sunX, hold).b);
  float edge = 1. / (RIB * px);
  float bright = dot(col * col, vec3(.2126, .7152, .0722));
  col *= mix(.72 + .4 * smoothstep(-.5, .42, f), 1.02, .75 * smoothstep(.45, .85, bright));
  col *= 1. - .5 * smoothstep(.5 - 2.5 * edge, .5, f);
  col *= inversesqrt(1. + hold * bright / .3);
  gl_FragColor = vec4(col, 1.);
}`;

/** Fluted-glass artwork. It is drawn once per section and size, and only moves while the section changes. `cover` is for a whole window: larger ribs, and calm places where the connect page has its text. */
export function HeroArt({ tone, cover = false }: { tone: Tone; cover?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const draw = useRef<((colors: Rgb[], t: number) => void) | null>(null);
  const state = useRef(PALETTE[tone]);

  useEffect(() => {
    const canvas = ref.current!;
    const gl = canvas.getContext('webgl', { antialias: false, alpha: false, preserveDrawingBuffer: true });
    // Without a graphics card, the CSS gradient behind the canvas stays visible.
    if (!gl) return;
    let uniform: (name: string) => WebGLUniformLocation | null;
    const setup = () => {
      const program = gl.createProgram()!;
      for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
      gl.useProgram(program);
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const at = gl.getAttribLocation(program, 'p');
      gl.enableVertexAttribArray(at);
      gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
      uniform = (name) => gl.getUniformLocation(program, name);
      return true;
    };
    if (!setup()) return;
    draw.current = (colors, t) => {
      if (gl.isContextLost() || !canvas.width) return;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(uniform('size'), canvas.width, canvas.height);
      gl.uniform1f(uniform('px'), (canvas.width / canvas.clientWidth) * (cover ? 1.5 : 1));
      gl.uniform1f(uniform('t'), t);
      gl.uniform1f(uniform('cover'), cover ? 1 : 0);
      COLORS.forEach((name, i) => gl.uniform3fv(uniform(name), colors[i]));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      canvas.dataset.ready = 'true';
    };
    const redraw = () => draw.current?.(state.current.colors, state.current.t);
    // In device pixels, so that moving to a screen with another scale redraws it too.
    const observer = new ResizeObserver(([{ devicePixelContentBoxSize: [box] }]) => {
      canvas.width = box.inlineSize;
      canvas.height = box.blockSize;
      redraw();
    });
    observer.observe(canvas, { box: 'device-pixel-content-box' });
    const lost = (e: Event) => e.preventDefault();
    const restored = () => { if (setup()) redraw(); };
    canvas.addEventListener('webglcontextlost', lost);
    canvas.addEventListener('webglcontextrestored', restored);
    return () => {
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', lost);
      canvas.removeEventListener('webglcontextrestored', restored);
      draw.current = null;
    };
  }, [cover]);

  useEffect(() => {
    const from = state.current, to = PALETTE[tone];
    if (from === to) return;
    const finish = () => { state.current = to; draw.current?.(to.colors, to.t); };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return finish();
    let frame = 0;
    const start = performance.now();
    const step = (now: number) => {
      const k = Math.min(1, (now - start) / 800);
      if (k === 1) return finish();
      const e = 1 - (1 - k) ** 3, mix = (a: number, b: number) => a + (b - a) * e;
      state.current = { t: mix(from.t, to.t), colors: from.colors.map((c, i) => c.map((v, j) => mix(v, to.colors[i][j])) as Rgb) };
      draw.current?.(state.current.colors, state.current.t);
      frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [tone]);

  return <canvas ref={ref} className="hero-art" aria-hidden="true" />;
}
