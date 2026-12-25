// Draws build/icon.png: the flare of the logo (src/renderer/src/ui/logo.tsx) behind the fluted
// glass of the header artwork. The same picture for the tray, src/main/tray.png, is only 64 pixels
// wide, because it becomes a part of the program. Usage: npm run icon
import electronPath from 'electron';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron } from 'playwright-core';

const SHADER = `
precision highp float;
const float SIZE = 1024., HALF = .97, RIBS = 7.;
float outline(vec2 p) { vec2 d = abs(p) - HALF + .44; return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - .44; }
float flare(vec2 p) { p = abs(p) / .88; return 1. - pow(pow(p.x, .52) + pow(p.y, .52), 1. / .52); }
float band(float at, float width) { at /= width; return exp(-at * at); }
vec3 scene(vec2 p) {
  float y = p.y + .07 * sin(p.x * 4. + .6);
  vec3 col = mix(vec3(.03, .075, .035), vec3(.25, .31, .05), smoothstep(-.9, .9, p.x * .7 - y));
  col = mix(col, vec3(.74, .71, .2), .85 * band(y + .42, .15) * smoothstep(-.35, .55, p.x));
  col = mix(col, vec3(.5, .52, .1), .75 * band(y - .5, .15) * smoothstep(.7, -.5, p.x));
  col += vec3(.3, .3, .12) * exp(-dot(p, p) * 5.);
  return mix(col, vec3(1., .985, .9), smoothstep(-.012, .012, flare(p)));
}
void main() {
  vec2 p = gl_FragCoord.xy / SIZE * 2. - 1.;
  p.y = -p.y;
  float rib = 2. * HALF / RIBS, k = (p.x + HALF) / rib, f = fract(k) - .5, middle = (floor(k) + .5) * rib - HALF, lens = f * 1.7 * rib;
  vec3 col = vec3(scene(vec2(middle + lens * .97, p.y)).r, scene(vec2(middle + lens, p.y)).g, scene(vec2(middle + lens * 1.03, p.y)).b);
  float bright = .8 * smoothstep(.6, .95, dot(col, vec3(.3, .6, .1)));
  col *= mix(.7 + .44 * smoothstep(-.5, .4, f), 1., bright);
  col *= 1. - .35 * smoothstep(.44, .5, f) * (1. - .75 * bright);
  float edge = outline(p);
  col += .16 * smoothstep(-.03, 0., edge) * smoothstep(.3, -1., p.y);
  float alpha = 1. - smoothstep(-.002, .002, edge);
  gl_FragColor = vec4(col * alpha, alpha);
}`;

const dir = mkdtempSync(join(tmpdir(), 'slopflare-icon-'));
writeFileSync(join(dir, 'main.cjs'), "const {app,BrowserWindow}=require('electron');app.whenReady().then(()=>new BrowserWindow({show:false}).loadURL('about:blank'))");
const app = await _electron.launch({ executablePath: electronPath, args: [join(dir, 'main.cjs'), `--user-data-dir=${join(dir, 'profile')}`] });
try {
  const page = await app.firstWindow();
  // Drawn on a canvas, because a hidden window never paints and cannot be captured.
  const urls = await page.evaluate((shader) => {
    const big = Object.assign(document.createElement('canvas'), { width: 1024, height: 1024 });
    const gl = big.getContext('webgl', { preserveDrawingBuffer: true });
    const program = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, 'attribute vec2 p;void main(){gl_Position=vec4(p,0.,1.);}'], [gl.FRAGMENT_SHADER, shader]]) {
      const part = gl.createShader(type);
      gl.shaderSource(part, source);
      gl.compileShader(part);
      if (!gl.getShaderParameter(part, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(part));
      gl.attachShader(program, part);
    }
    gl.linkProgram(program);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const at = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 2, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // Half the size, which smooths the edges. Smaller ones are made in steps, for the same reason.
    const pictures = {};
    let last = big;
    for (let size = 512; size >= 64; size /= 2) {
      const canvas = Object.assign(document.createElement('canvas'), { width: size, height: size });
      canvas.getContext('2d').drawImage(last, 0, 0, size, size);
      pictures[size] = canvas.toDataURL('image/png');
      last = canvas;
    }
    return pictures;
  }, SHADER);
  for (const [file, url] of [['build/icon.png', urls[512]], ['src/main/tray.png', urls[64]]]) writeFileSync(join(import.meta.dirname, '..', file), Buffer.from(url.split(',')[1], 'base64'));
} finally {
  await app.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
