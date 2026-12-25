// Squirt renderer: a small ray tracer in a fragment shader, at about Virtual Boy resolution in four greys, with only the water a little blue.
// The scene (gun, board, rail, wet floor) is traced per pixel, with shadow and mirror rays. The water is too many drops to trace, so
// they are first blended into one smooth surface here on the cpu (depth + normal per pixel); the shader then treats that surface like
// any other thing a ray can hit and sends reflected and refracted rays on from it. The wet floor gets a second, mirrored water image.
//   PA.SquirtRender.create(canvas) -> {draw(sim, view), resize(), ok}     view = {t, over}
(() => {
'use strict';
const PA = globalThis.PA = globalThis.PA || {};

// ---------- tunables ----------
const PIXELS = 384 * 224;                       // about this many art pixels, whatever the shape of the screen
const EYE = [0, 1.56, 0];
const DOWN = 0.62, FOCAL = 0.95, WIDE = 0.5;    // tangent at the bottom edge; focal length in heights; half width that must fit, as a tangent
const FOLLOW = [0.22, 0.1];                     // how much the head turns with the gun
const FAR = 10;                                 // depth range of the water image
const DROP = 0.021, SKIN = 0.14;                // drop radius; drops this close behind the front one melt into it
const BLUE = 'vec3(.70, .87, 1.)';               // tint of the water, on top of the grey
const RIPPLE = 1.4;                             // seconds a ring on the floor lives

const VS = 'attribute vec2 p; void main() { gl_Position = vec4(p, 0., 1.); }';
const FS = `
precision highp float;
uniform vec2 uRes; uniform float uF, uCy, uTime, uOver;
uniform vec3 uEye; uniform mat3 uCam;                      // camera: right, up, forward
uniform vec3 uC, uPivot, uTop; uniform mat3 uB; uniform vec2 uSize; uniform float uSoak, uFlash;
uniform vec3 uG; uniform mat3 uGun; uniform float uTank;
uniform vec3 uRip[8];                                      // x, z, age
uniform sampler2D uWater;
const vec3 LIGHT = vec3(-1.6, 4.2, 0.6);
const float RAIL = ${'2.45'};

float capsule(vec3 ro, vec3 rd, vec3 a, vec3 b, float r) {
  vec3 ba = b - a, oa = ro - a;
  float baba = dot(ba, ba), bard = dot(ba, rd), baoa = dot(ba, oa), rdoa = dot(rd, oa), oaoa = dot(oa, oa);
  float A = baba - bard * bard, B = baba * rdoa - baoa * bard, C = baba * oaoa - baoa * baoa - r * r * baba, h = B * B - A * C;
  if (h < 0.) return 1e5;
  float t = (-B - sqrt(h)) / A, y = baoa + t * bard;
  if (y > 0. && y < baba) return t > 0. ? t : 1e5;
  vec3 oc = y <= 0. ? oa : ro - b;
  B = dot(rd, oc); C = dot(oc, oc) - r * r; h = B * B - C;
  t = h > 0. ? -B - sqrt(h) : 1e5;
  return t > 0. ? t : 1e5;
}
vec3 capN(vec3 p, vec3 a, vec3 b) { vec3 ba = b - a; return normalize(p - a - ba * clamp(dot(p - a, ba) / dot(ba, ba), 0., 1.)); }

// the disc, in its own frame: q = point there, n = normal there
float disc(vec3 ro, vec3 rd, out vec3 q, out vec3 n) {
  vec3 o = (ro - uC) * uB, d = rd * uB;
  float s = d.z > 0. ? -1. : 1., t = (s * uSize.y - o.z) / d.z;
  q = o + d * t; n = vec3(0., 0., s);
  if (t > 0. && dot(q.xy, q.xy) < uSize.x * uSize.x) return t;
  float a = dot(d.xy, d.xy), b = dot(o.xy, d.xy), h = b * b - a * (dot(o.xy, o.xy) - uSize.x * uSize.x);
  if (h < 0.) return 1e5;
  t = (-b - sqrt(h)) / a; q = o + d * t; n = vec3(q.xy / uSize.x, 0.);
  return t > 0. && abs(q.z) < uSize.y ? t : 1e5;
}
// bull, then alternating wedges with a bright double and treble ring; the rim is the gauge
vec2 face(vec2 p) {                                        // paint, own glow
  float r = length(p) / uSize.x, a = atan(p.x, p.y), w = mod(floor(a / 0.314159 + .5), 2.);
  if (r < .16) return vec2(1., .3 + .5 * uFlash);
  if (r < .19) return vec2(.0);
  if (r > .9) return a + 3.14159 < uSoak * 6.28318 ? vec2(1., .9) : vec2(.2, .03);
  if (r > .87) return vec2(0.);
  if (r > .74) return vec2(mix(.75, .14, w), 0.);
  if (r > .42 && r < .5) return vec2(1. - w * .15, .12 * (1. - w));
  return vec2(mix(.1, .62, w), 0.);
}

float box(vec3 p, vec3 b, float r) { vec3 q = abs(p) - b; return length(max(q, 0.)) + min(max(q.x, max(q.y, q.z)), 0.) - r; }
float tube(vec3 p, float a, float b, float r) { vec2 d = vec2(length(p.xy) - r, abs(p.z - .5 * (a + b)) - .5 * (b - a)); return min(max(d.x, d.y), 0.) + length(max(d, 0.)); }
const vec3 TANK = vec3(0., .078, .07);
vec2 gun(vec3 p) {                                         // distance, part
  float body = box(p - vec3(0., -.005, .07), vec3(.02, .028, .12), .014);
  vec3 h = p - vec3(0., -.1, -.02); h.z += h.y * -.3;
  body = min(body, box(h, vec3(.012, .07, .02), .01));
  body = min(body, tube(p - vec3(0., .03, 0.), .1, .40, .017));
  float tip = tube(p - vec3(0., .03, 0.), .385, .43, .025);
  tip = min(tip, tube(p - vec3(0., .03, 0.), .27, .285, .025));
  tip = min(tip, tube(p - vec3(0., -.022, 0.), .2, .33, .021));                                    // the pump
  float tank = length((p - TANK) * vec3(1., 1., .7)) - .046;
  vec2 d = vec2(body, 1.);
  if (tip < d.x) d = vec2(tip, 2.);
  if (tank < d.x) d = vec2(tank, 3.);
  return d;
}

// material: 0 nothing, 1 floor, 2 board, 3 metal
float hit(vec3 ro, vec3 rd, out float m, out vec3 n, out vec3 q) {
  float t = 1e4, s; vec3 qq, nn; m = 0.; n = vec3(0., 1., 0.); q = vec3(0.);
  if (rd.y < 0.) { t = -ro.y / rd.y; m = 1.; }
  s = disc(ro, rd, qq, nn);
  if (s < t) { t = s; m = 2.; n = uB * nn; q = qq; }
  vec3 a = vec3(-2.7, RAIL, uPivot.z), b = vec3(2.7, RAIL, uPivot.z), f = vec3(-2.7, 0., uPivot.z), g = vec3(2.7, 0., uPivot.z);
  s = capsule(ro, rd, a, b, .022); if (s < t) { t = s; m = 3.; n = capN(ro + rd * s, a, b); }
  s = capsule(ro, rd, a, f, .035); if (s < t) { t = s; m = 3.; n = capN(ro + rd * s, a, f); }
  s = capsule(ro, rd, b, g, .035); if (s < t) { t = s; m = 3.; n = capN(ro + rd * s, b, g); }
  s = capsule(ro, rd, uPivot, uTop, .013); if (s < t) { t = s; m = 3.; n = capN(ro + rd * s, uPivot, uTop); }
  a = uPivot - vec3(.07, 0., 0.); b = uPivot + vec3(.07, 0., 0.);
  s = capsule(ro, rd, a, b, .045); if (s < t) { t = s; m = 3.; n = capN(ro + rd * s, a, b); }
  return t;
}
float sky(vec3 d) { return .26 * exp(-max(d.y, 0.) * 45.) + 1.2 * pow(max(dot(d, normalize(vec3(-.45, .75, -.35))), 0.), 24.); }
float shade(vec3 p, vec3 rd, float m, vec3 n, vec3 q) {
  if (m == 0.) return sky(rd);
  vec3 l = LIGHT - p; float d = length(l); l /= d;
  float lam = max(dot(n, l), 0.), spec = pow(max(dot(reflect(rd, n), l), 0.), 30.);
  if (m == 1.) {
    vec3 a, b; if (disc(p, l, a, b) < d) lam *= .12;
    float c = mod(floor(p.x * 1.6 + .5) + floor(p.z * 1.6), 2.), far = length(p - uEye);
    return mix(.62 * c * lam, .0, smoothstep(3., 11., far));
  }
  if (m == 2.) { vec2 f = abs(q.z) > uSize.y * .98 && q.z < 0. ? face(q.xy) : vec2(.3, 0.); return f.x * (.22 + .85 * lam) + f.y + spec * .25; }
  return .16 + .5 * lam + spec;
}
float trace(vec3 ro, vec3 rd) { float m; vec3 n, q; float t = hit(ro, rd, m, n, q); return shade(ro + rd * t, rd, m, n, q); }

float bayer(vec2 p) {                                      // 4 x 4 ordered dither, 0..1
  vec2 a = mod(p, 2.), b = mod(floor(p / 2.), 2.);
  float i = mod(2. * a.x + 3. * a.y, 4.), j = mod(2. * b.x + 3. * b.y, 4.);
  return (4. * i + j + .5) / 16.;
}
// water at an art pixel: depth along the view axis (0 = none) and its normal in camera axes. half = 0 seen directly, 1 mirrored in the floor
float water(vec2 px, float half_, out vec3 n) {
  px = clamp(px, vec2(.5), uRes - .5);
  vec4 w = texture2D(uWater, vec2(px.x / uRes.x, (px.y + half_ * uRes.y) / (2. * uRes.y)));
  vec2 k = (w.ba * 255. - 128.) / 127.;
  n = vec3(k, -sqrt(max(0., 1. - dot(k, k))));
  return (w.r * 65280. + w.g * 255.) / 65535. * ${FAR.toFixed(1)};
}
float wet(vec3 p, vec3 rd, vec3 n) {
  float fres = .08 + .92 * pow(1. - max(dot(-rd, n), 0.), 4.);
  vec3 l = normalize(LIGHT - p), thru = refract(rd, n, .75);
  float spec = pow(max(dot(reflect(rd, n), l), 0.), 18.);
  return .52 + .35 * trace(p + rd * .05, thru) + fres * trace(p + n * .01, reflect(rd, n)) + .5 * max(dot(n, l), 0.) + .9 * spec;
}

void main() {
  vec2 px = gl_FragCoord.xy;
  vec3 v = vec3((px.x - uRes.x * .5) / uF, (px.y - uCy) / uF, 1.);
  float k = 1. / length(v);                                // depth = distance * k
  vec3 rd = uCam * (v * k), ro = uEye, n, q, wn;
  float m, t = hit(ro, rd, m, n, q), col, blue = 0.;     // blue: how much of this pixel is water

  // the gun: marched in its own frame, only where the ray comes near it
  vec3 go = (ro - uG) * uGun, gd = rd * uGun, gc = go - vec3(0., .0, .16);
  float b = dot(gc, gd), h = b * b - dot(gc, gc) + .1;
  if (h > 0.) {
    float s = max(0., -b - sqrt(h)), e = -b + sqrt(h); vec2 g = vec2(1., 0.);
    for (int i = 0; i < 40; i++) { g = gun(go + gd * s); if (g.x < .0007 || s > e) break; s += g.x * .9; }
    if (g.x < .002 && s < t) {
      t = s; m = 3. + g.y;
      vec3 p = go + gd * s; vec2 o = vec2(.0008, 0.);
      n = uGun * normalize(vec3(gun(p + o.xyy).x - gun(p - o.xyy).x, gun(p + o.yxy).x - gun(p - o.yxy).x, gun(p + o.yyx).x - gun(p - o.yyx).x));
      q = p;
    }
  }
  vec3 p = ro + rd * t;
  if (m > 3.5) {
    vec3 l = normalize(vec3(-.5, .8, -.15)), r = reflect(rd, n);
    float lam = max(dot(n, l), 0.), spec = pow(max(dot(r, l), 0.), 22.), rim = pow(1. - max(dot(-rd, n), 0.), 3.);
    if (m < 4.5) col = .06 + .3 * lam + .5 * spec + .5 * rim;
    else if (m < 5.5) col = .25 + .7 * lam + .5 * spec;
    else {                                                 // glass tank: the water level is the pressure
      vec3 w = uGun * (q - TANK);
      float level = mix(-.042, .042, uTank);
      blue = w.y < level ? 1. : 0.;
      col = (w.y < level ? .62 + .2 * lam : .06) + (abs(w.y - level) < .004 ? .5 : 0.) + .5 * rim + spec;
    }
  } else if (m == 1.) {
    vec2 g = vec2(0.);                                     // rings spreading from where drops landed tilt the mirror
    for (int i = 0; i < 8; i++) {
      vec2 d = p.xz - uRip[i].xy; float r = length(d) + 1e-4, age = uRip[i].z, x = r - age * .75;
      if (age < ${RIPPLE.toFixed(2)}) g += d / r * sin(x * 42.) * exp(-x * x * 60.) * (1. - age / ${RIPPLE.toFixed(2)});
    }
    vec3 fn = normalize(vec3(g.x * .16, 1., g.y * .16)), r = reflect(rd, fn);
    r.y = abs(r.y);
    float fres = .22 + .6 * pow(1. - max(dot(-rd, fn), 0.), 3.);
    col = shade(p, rd, m, n, q) + dot(g, vec2(.25, .35));
    float mirror = trace(p + vec3(0., .001, 0.), r);
    float wd = water(floor(px + g * 5.) + .5, 1., wn);
    if (wd > t * k) { mirror = .55 + .35 * wn.y; blue = .7; }
    col = mix(col, mirror, fres);
  } else col = shade(p, rd, m, n, q);

  float wd = water(px, 0., wn);
  if (wd > 0. && wd < t * k + .02) { vec3 wp = ro + rd * (wd / k); col = wet(wp, rd, normalize(uCam * wn)); blue = 1.; }

  col = clamp(col, 0., 1.) * (1. - .45 * uOver);
  float s = floor(min(max(col - .02, 0.) * 3.06 + bayer(floor(px)) * .98, 3.));     // four shades: off, dim, mid, full
  gl_FragColor = vec4(s / 3. * mix(vec3(1.), ${BLUE}, blue), 1.);
}`;

const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

// how the picture sits on the screen: bottom edge at a fixed angle so the gun always rises from it; tall screens get more sky
function lens(w, h) {
  const f = Math.min(FOCAL * h, w / 2 / WIDE);
  return { w, h, f, cy: DOWN * f };
}
function camera(sim) {
  const yaw = sim.gun.yaw * FOLLOW[0], pitch = (sim.gun.pitch - 0.3) * FOLLOW[1], cp = Math.cos(pitch);
  const F = [Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp], R = [Math.cos(yaw), 0, -Math.sin(yaw)];
  return { R, U: cross(F, R), F };              // x right, y up, z away is left-handed, hence F x R
}

// ---------- drops -> one smooth surface ----------
function makeSurface(L) {
  const { w, h } = L, N = w * h, front = new Float32Array(2 * N), sum = new Float32Array(2 * N), sz = new Float32Array(2 * N), sx = new Float32Array(2 * N), sy = new Float32Array(2 * N);
  const pixels = new Uint8Array(2 * N * 4);
  const X = new Float32Array(PA.SquirtSim.MAX * 2), Y = X.slice(), Z = X.slice(), S = X.slice();
  function build(sim, cam) {
    const { R, U, F } = cam, n = sim.count;
    front.fill(FAR); sum.fill(0); sz.fill(0); sx.fill(0); sy.fill(0); pixels.fill(0);
    for (let i = 0; i < n; i++) {
      const size = DROP * (sim.where[i] === 2 ? 0.7 : 0.62 + 0.38 * Math.min(1, sim.dens[i])) * Math.min(1, 0.3 + sim.life[i] * 4);
      for (let m = 0; m < 2; m++) {             // m = 1: seen in the floor
        const dx = sim.x[i] - EYE[0], dy = (m ? -sim.y[i] : sim.y[i]) - EYE[1], dz = sim.z[i] - EYE[2], c = dx * F[0] + dy * F[1] + dz * F[2], k = i * 2 + m;
        if (c < 0.3) { Z[k] = 0; continue; }
        Z[k] = c; S[k] = size;
        X[k] = w / 2 + L.f * (dx * R[0] + dy * R[1] + dz * R[2]) / c; Y[k] = L.cy + L.f * (dx * U[0] + dy * U[1] + dz * U[2]) / c;
      }
    }
    for (let pass = 0; pass < 2; pass++) for (let k = 0; k < 2 * n; k++) {
      const c = Z[k];
      if (!c) continue;
      const base = (k & 1) * N, r = Math.max(0.72, S[k] * L.f / c), px = X[k], py = Y[k];
      const x0 = Math.max(0, Math.ceil(px - r - 0.5)), x1 = Math.min(w - 1, Math.floor(px + r - 0.5)), y0 = Math.max(0, Math.ceil(py - r - 0.5)), y1 = Math.min(h - 1, Math.floor(py + r - 0.5));
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const u = (x + 0.5 - px) / r, v = (y + 0.5 - py) / r, q = u * u + v * v;
        if (q > 1) continue;
        const o = base + y * w + x, d = c - S[k] * Math.sqrt(1 - q);
        if (!pass) { if (d < front[o]) front[o] = d; }
        else if (d < front[o] + SKIN) { const a = 1.02 - q; sum[o] += a; sz[o] += a * d; sx[o] += a * u; sy[o] += a * v; }
      }
    }
    for (let o = 0; o < 2 * N; o++) {
      const a = sum[o];
      if (!a) continue;
      const d = Math.min(65535, sz[o] / a / FAR * 65535) | 0, p = o * 4;
      pixels[p] = d >> 8; pixels[p + 1] = d & 255; pixels[p + 2] = 128.5 + 127 * sx[o] / a; pixels[p + 3] = 128.5 + 127 * sy[o] / a;
    }
    return pixels;
  }
  return { build, pixels };
}

function create(canvas) {
  const gl = canvas.getContext('webgl', { alpha: false, antialias: false, depth: false });
  if (!gl) return { ok: false, draw() {}, resize() {} };
  let U, L = null, surface = null, lost = false;

  function setUp() {
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, src); gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(prog, sh);
    }
    gl.bindAttribLocation(prog, 0, 'p'); gl.linkProgram(prog); gl.useProgram(prog);
    U = new Proxy({}, { get: (c, k) => k in c ? c[k] : (c[k] = gl.getUniformLocation(prog, k)) });
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);      // one triangle over everything
    gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const k of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D, k, gl.NEAREST);
    for (const k of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, k, gl.CLAMP_TO_EDGE);
  }
  canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; setUp(); });

  function resize() {
    const box = canvas.parentElement, dpr = window.devicePixelRatio || 1, W = Math.round(box.clientWidth * dpr), H = Math.round(box.clientHeight * dpr);
    if (!W || !H) return;
    const s = Math.max(1, Math.round(Math.sqrt(W * H / PIXELS)));      // whole device pixels, or the dither pattern would beat
    const w = Math.ceil(W / s), h = Math.ceil(H / s);
    canvas.style.width = w * s / dpr + 'px'; canvas.style.height = h * s / dpr + 'px';
    if (L && L.w === w && L.h === h) return;
    canvas.width = w; canvas.height = h;
    L = lens(w, h); surface = makeSurface(L);
  }

  function draw(sim, view) {
    if (lost) return;
    if (!L) resize();
    if (!L) return;
    const cam = camera(sim), b = sim.board, g = sim.gun, flat = m => [...m[0], ...m[1], ...m[2]];
    gl.viewport(0, 0, L.w, L.h);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, L.w, 2 * L.h, 0, gl.RGBA, gl.UNSIGNED_BYTE, surface.build(sim, cam));
    gl.uniform2f(U.uRes, L.w, L.h); gl.uniform1f(U.uF, L.f); gl.uniform1f(U.uCy, L.cy); gl.uniform1f(U.uOver, view.over ? 1 : 0);
    gl.uniform3fv(U.uEye, EYE); gl.uniformMatrix3fv(U.uCam, false, [...cam.R, ...cam.U, ...cam.F]);
    gl.uniform3fv(U.uC, b.c); gl.uniform3fv(U.uPivot, b.pivot); gl.uniform3fv(U.uTop, b.c.map((v, i) => v + b.R[1][i] * b.r * 0.98));
    gl.uniformMatrix3fv(U.uB, false, flat(b.R)); gl.uniform2f(U.uSize, b.r, PA.SquirtSim.BOARD.thick / 2);
    gl.uniform1f(U.uSoak, b.soak); gl.uniform1f(U.uFlash, b.flash);
    gl.uniform3fv(U.uG, g.pivot); gl.uniformMatrix3fv(U.uGun, false, flat(g.R)); gl.uniform1f(U.uTank, g.pressure);
    const rip = [];
    for (let i = 0; i < 8; i++) { const r = sim.ripples[i]; rip.push(r ? r.x : 0, r ? r.z : 0, r ? sim.time - r.t : 99); }
    gl.uniform3fv(U.uRip, rip);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  setUp(); resize();
  return { ok: true, draw, resize };
}

PA.SquirtRender = { create, lens, camera, makeSurface, EYE, FAR };
if (typeof module !== 'undefined') module.exports = PA;
})();
