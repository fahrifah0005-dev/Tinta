// GLSL for the ink engine.
// Conventions: velocity is stored in SIM CELLS per second (cell size equal on both axes), the
// domain is periodic (REPEAT) so ink is never lost at the edges, positions are in uv, radii in
// HEIGHT units (resolution independent). Ink = 6 concentrations (tex0.rgba, tex1.rg) summing to 1.
const HEAD = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 vUv;
`;

const TAU = "6.28318530718";

/** Periodic quasi-random stream function: divergence-free "current", integer wave numbers so it tiles. */
const STREAM = `
const vec2 WK[6] = vec2[6](vec2(1.,2.), vec2(-2.,1.), vec2(3.,-1.), vec2(1.,-3.), vec2(-3.,-2.), vec2(4.,3.));
const float WW[6] = float[6](0.113, -0.071, 0.167, -0.131, 0.053, 0.211);
const float WP[6] = float[6](0.3, 2.1, 4.0, 5.2, 1.1, 3.3);
// psi = sum a_i sin(tau k.uv + w t + p);  v = (dpsi/dy, -dpsi/dx).  Amplitude a_i ~ |k|^-1.5 gives velocity ~ |k|^-0.5.
vec2 streamVel(vec2 uv, float t, float kScale, float aspect) {
  vec2 v = vec2(0.0);
  for (int i = 0; i < 6; i++) {
    vec2 k = WK[i] * kScale;
    float ph = ${TAU} * dot(k, uv) + WW[i] * t * (1.0 + 0.35 * kScale) + WP[i];
    float amp = 0.12 / pow(length(k), 0.5);
    v += vec2(k.y, -k.x / aspect) / length(k) * cos(ph) * amp;
  }
  return v; // height units / s
}
`;

const OKLAB = `
vec3 oklabToLinear(vec3 c) {
  float l_ = c.x + 0.3963377774 * c.y + 0.2158037573 * c.z;
  float m_ = c.x - 0.1055613458 * c.y - 0.0638541728 * c.z;
  float s_ = c.x - 0.0894841775 * c.y - 1.2914855480 * c.z;
  float l = l_ * l_ * l_; float m = m_ * m_ * m_; float s = s_ * s_ * s_;
  return vec3( 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
              -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
              -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s);
}
bool inGamut(vec3 c) { return all(greaterThanEqual(c, vec3(-0.0005))) && all(lessThanEqual(c, vec3(1.0005))); }
// OKLCH -> linear sRGB; when out of gamut, binary-search the chroma (hue and lightness are kept).
vec3 lchToLinear(float L, float C, float hDeg) {
  L = clamp(L, 0.0, 1.0);
  float h = radians(hDeg);
  vec2 cs = vec2(cos(h), sin(h));
  vec3 rgb = oklabToLinear(vec3(L, C * cs.x, C * cs.y));
  if (inGamut(rgb)) return rgb;
  float lo = 0.0; float hi = C;
  for (int i = 0; i < 7; i++) {
    float mid = 0.5 * (lo + hi);
    if (inGamut(oklabToLinear(vec3(L, mid * cs.x, mid * cs.y)))) lo = mid; else hi = mid;
  }
  return clamp(oklabToLinear(vec3(L, lo * cs.x, lo * cs.y)), 0.0, 1.0);
}
`;

const COMMON_SAMPLE = `
vec3 smoothSample(sampler2D t, vec2 uv, vec2 tx) {
  vec3 s = texture(t, uv).rgb * 0.4;
  s += texture(t, uv + vec2( tx.x,  tx.y) * 0.75).rgb * 0.15;
  s += texture(t, uv + vec2(-tx.x,  tx.y) * 0.75).rgb * 0.15;
  s += texture(t, uv + vec2( tx.x, -tx.y) * 0.75).rgb * 0.15;
  s += texture(t, uv + vec2(-tx.x, -tx.y) * 0.75).rgb * 0.15;
  return s;
}
`;

export const FRAG = {
  copy: `${HEAD}
uniform sampler2D uTex; out vec4 o;
void main() { o = texture(uTex, vUv); }`,

  copyMrt: `${HEAD}
uniform sampler2D uTex0; uniform sampler2D uTex1;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() { o0 = texture(uTex0, vUv); o1 = texture(uTex1, vUv); }`,

  scale: `${HEAD}
uniform sampler2D uTex; uniform float uValue; out vec4 o;
void main() { o = texture(uTex, vUv) * uValue; }`,

  // Seed ink: smooth periodic noise partitions the canvas between the 6 colours by target proportion.
  initInk: `${HEAD}
uniform vec4 uSeed[6]; uniform float uTarget[6]; uniform float uGain;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() {
  float e[6]; float sum = 0.0;
  for (int i = 0; i < 6; i++) {
    vec4 s = uSeed[i]; vec2 p = vUv;
    float f = sin(${TAU} * (p.x + 2.0 * p.y) + s.x) * 0.55 + sin(${TAU} * (2.0 * p.x - p.y) + s.y) * 0.45
            + sin(${TAU} * (3.0 * p.x + 3.0 * p.y) + s.z) * 0.32 + sin(${TAU} * (-4.0 * p.x + 2.0 * p.y) + s.w) * 0.24
            + sin(${TAU} * (5.0 * p.x + 1.0 * p.y) + s.y * 1.7) * 0.16;
    e[i] = exp(uGain * f + log(uTarget[i]));
    sum += e[i];
  }
  o0 = vec4(e[0], e[1], e[2], e[3]) / sum;
  o1 = vec4(e[4], e[5], 0.0, 0.0) / sum;
}`,

  velSplat: `${HEAD}
uniform sampler2D uVel; uniform float uAspect; uniform int uMomN; uniform int uVortN;
uniform vec4 uMom[16];   // x, y, radius, unused
uniform vec2 uMomV[16];  // velocity added at the centre (cells/s)
uniform vec4 uVort[16];   // x, y, radius, circulation (cells/s)
out vec4 o;
vec2 wrapDelta(vec2 d) { return d - floor(d + 0.5); }
void main() {
  vec2 v = texture(uVel, vUv).xy;
  for (int i = 0; i < 16; i++) {
    if (i >= uMomN) break;
    vec2 d = wrapDelta(vUv - uMom[i].xy) * vec2(uAspect, 1.0);
    v += uMomV[i] * exp(-dot(d, d) / (uMom[i].z * uMom[i].z));
  }
  // Gaussian vortex: tangential speed = gamma * (|d|/r) * exp(-|d|^2/r^2); a +/- pair forms a dipole jet.
  for (int i = 0; i < 16; i++) {
    if (i >= uVortN) break;
    vec2 d = wrapDelta(vUv - uVort[i].xy) * vec2(uAspect, 1.0);
    float r = uVort[i].z;
    v += uVort[i].w * vec2(-d.y, d.x) / r * exp(-dot(d, d) / (r * r));
  }
  o = vec4(v, 0.0, 1.0);
}`,

  forces: `${HEAD}
uniform sampler2D uVel; uniform sampler2D uInk0; uniform sampler2D uInk1;
uniform float uDt; uniform float uTime; uniform float uAspect; uniform float uSimH;
uniform float uCurrent; uniform float uRelax; uniform float uGyre; uniform float uBuoy; uniform float uMaxSpeed;
uniform float uHeavy[6];
out vec4 o;
${STREAM}
void main() {
  vec2 vel = texture(uVel, vUv).xy;
  // Slow base current: velocity relaxes toward the stream field (never stagnant, never explodes).
  vec2 cur = streamVel(vUv, uTime, 1.0, uAspect) * uSimH * uCurrent;
  vel += (cur - vel) * min(1.0, uRelax * uDt);
  // Global gyre (bass tide).
  vec2 d = (vUv - 0.5) * vec2(uAspect, 1.0);
  vel += uGyre * uSimH * vec2(-d.y, d.x) * exp(-dot(d, d) * 3.0) * uDt;
  // Buoyancy: heavier colours sink, lighter rise -> billowing plumes where colours meet.
  vec4 a = texture(uInk0, vUv); vec4 b = texture(uInk1, vUv);
  float dens = a.x * uHeavy[0] + a.y * uHeavy[1] + a.z * uHeavy[2] + a.w * uHeavy[3] + b.x * uHeavy[4] + b.y * uHeavy[5];
  vel.y -= uBuoy * uSimH * dens * uDt;
  // Soft speed limit: anything above the ceiling is compressed, so motion can never turn violent.
  float sp = length(vel);
  float lim = uMaxSpeed * uSimH;
  if (sp > lim) vel *= (lim + (sp - lim) / (1.0 + (sp - lim) / (0.35 * lim))) / sp;
  o = vec4(vel, 0.0, 1.0);
}`,

  curl: `${HEAD}
uniform sampler2D uVel; uniform vec2 uTexel; out vec4 o;
void main() {
  float L = texture(uVel, vUv - vec2(uTexel.x, 0.0)).y; float R = texture(uVel, vUv + vec2(uTexel.x, 0.0)).y;
  float B = texture(uVel, vUv - vec2(0.0, uTexel.y)).x; float T = texture(uVel, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(0.5 * ((R - L) - (T - B)), 0.0, 0.0, 1.0);
}`,

  vorticity: `${HEAD}
uniform sampler2D uVel; uniform sampler2D uCurl; uniform vec2 uTexel; uniform float uStrength; uniform float uDt; out vec4 o;
void main() {
  float L = texture(uCurl, vUv - vec2(uTexel.x, 0.0)).x; float R = texture(uCurl, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uCurl, vUv - vec2(0.0, uTexel.y)).x; float T = texture(uCurl, vUv + vec2(0.0, uTexel.y)).x;
  float C = texture(uCurl, vUv).x;
  // Vorticity confinement (Fedkiw et al.): push velocity along the gradient of |curl| rotated 90 degrees.
  vec2 force = 0.5 * vec2(abs(T) - abs(B), abs(R) - abs(L));
  force /= length(force) + 1e-4;
  force *= uStrength * C; force.y *= -1.0;
  vec2 vel = texture(uVel, vUv).xy + force * uDt;
  o = vec4(clamp(vel, -1000.0, 1000.0), 0.0, 1.0);
}`,

  divergence: `${HEAD}
uniform sampler2D uVel; uniform vec2 uTexel; out vec4 o;
void main() {
  float L = texture(uVel, vUv - vec2(uTexel.x, 0.0)).x; float R = texture(uVel, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uVel, vUv - vec2(0.0, uTexel.y)).y; float T = texture(uVel, vUv + vec2(0.0, uTexel.y)).y;
  o = vec4(0.5 * ((R - L) + (T - B)), 0.0, 0.0, 1.0);
}`,

  pressure: `${HEAD}
uniform sampler2D uPressure; uniform sampler2D uDiv; uniform vec2 uTexel; out vec4 o;
void main() {
  float L = texture(uPressure, vUv - vec2(uTexel.x, 0.0)).x; float R = texture(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uPressure, vUv - vec2(0.0, uTexel.y)).x; float T = texture(uPressure, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4((L + R + B + T - texture(uDiv, vUv).x) * 0.25, 0.0, 0.0, 1.0); // Jacobi step of the Poisson equation
}`,

  gradient: `${HEAD}
uniform sampler2D uPressure; uniform sampler2D uVel; uniform vec2 uTexel; out vec4 o;
void main() {
  float L = texture(uPressure, vUv - vec2(uTexel.x, 0.0)).x; float R = texture(uPressure, vUv + vec2(uTexel.x, 0.0)).x;
  float B = texture(uPressure, vUv - vec2(0.0, uTexel.y)).x; float T = texture(uPressure, vUv + vec2(0.0, uTexel.y)).x;
  o = vec4(texture(uVel, vUv).xy - 0.5 * vec2(R - L, T - B), 0.0, 1.0);
}`,

  advectVel: `${HEAD}
uniform sampler2D uVel; uniform vec2 uTexel; uniform float uDt; uniform float uDecay; out vec4 o;
void main() {
  vec2 p = vUv - uDt * texture(uVel, vUv).xy * uTexel;
  o = vec4(texture(uVel, p).xy * uDecay, 0.0, 1.0);
}`,

  // Pass 1 of MacCormack: plain semi-Lagrangian (the "predictor") for both ink textures.
  advectInk: `${HEAD}
uniform sampler2D uSrc0; uniform sampler2D uSrc1; uniform sampler2D uVel; uniform vec2 uSimTexel; uniform float uDt;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() {
  vec2 p = vUv - uDt * texture(uVel, vUv).xy * uSimTexel;
  o0 = texture(uSrc0, p); o1 = texture(uSrc1, p);
}`,

  // Pass 2: corrector with min/max limiter (keeps edges crisp without overshoot), then
  // sharpening (counteracts numerical diffusion) and renormalisation (sum of concentrations = 1).
  macInk: `${HEAD}
uniform sampler2D uSrc0; uniform sampler2D uSrc1; uniform sampler2D uHat0; uniform sampler2D uHat1; uniform sampler2D uVel;
uniform vec2 uSimTexel; uniform float uDt; uniform float uSharpen;
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() {
  vec2 disp = texture(uVel, vUv).xy * uDt * uSimTexel;
  vec2 back = vUv - disp; vec2 fwd = vUv + disp;
  vec4 r0 = texture(uHat0, vUv) + 0.5 * (texture(uSrc0, vUv) - texture(uHat0, fwd));
  vec4 r1 = texture(uHat1, vUv) + 0.5 * (texture(uSrc1, vUv) - texture(uHat1, fwd));
  ivec2 sz = textureSize(uSrc0, 0);
  ivec2 i0 = ivec2(floor(back * vec2(sz) - 0.5));
  vec4 mn0 = vec4(1e9); vec4 mx0 = vec4(-1e9); vec4 mn1 = vec4(1e9); vec4 mx1 = vec4(-1e9);
  for (int j = 0; j < 2; j++) for (int i = 0; i < 2; i++) {
    ivec2 c = (i0 + ivec2(i, j) + sz * 4) % sz;
    vec4 a = texelFetch(uSrc0, c, 0); vec4 b = texelFetch(uSrc1, c, 0);
    mn0 = min(mn0, a); mx0 = max(mx0, a); mn1 = min(mn1, b); mx1 = max(mx1, b);
  }
  r0 = clamp(r0, mn0, mx0); r1 = clamp(r1, mn1, mx1);
  float e = 1.0 + uSharpen * uDt;
  r0 = pow(max(r0, vec4(1e-6)), vec4(e)); r1 = pow(max(r1, vec4(1e-6)), vec4(e));
  r1.zw = vec2(0.0);
  float sum = r0.x + r0.y + r0.z + r0.w + r1.x + r1.y;
  o0 = r0 / sum; o1 = r1 / sum;
}`,

  // Merged ink splats: each blob mixes the local concentrations toward a one-hot colour.
  inkSplat: `${HEAD}
uniform sampler2D uInk0; uniform sampler2D uInk1; uniform float uAspect; uniform int uN;
uniform vec4 uSp[8];  // x, y, radius, amount
uniform vec4 uSd[8];  // dir.x, dir.y, stretch, colour index
layout(location = 0) out vec4 o0; layout(location = 1) out vec4 o1;
void main() {
  vec4 a = texture(uInk0, vUv); vec4 b = texture(uInk1, vUv);
  float c[6]; c[0] = a.x; c[1] = a.y; c[2] = a.z; c[3] = a.w; c[4] = b.x; c[5] = b.y;
  for (int i = 0; i < 8; i++) {
    if (i >= uN) break;
    vec2 d = (vUv - uSp[i].xy); d -= floor(d + 0.5); d *= vec2(uAspect, 1.0);
    vec2 dir = uSd[i].xy; float along = dot(d, dir); float across = dot(d, vec2(-dir.y, dir.x));
    float r = uSp[i].z; float st = uSd[i].z;
    float g = exp(-(along * along) / (r * r * st * st) - (across * across) / (r * r));
    // Soft-edged blob (gaussian raised to a power flattens the core so drops read as discs, not smudges).
    float alpha = clamp(uSp[i].w * smoothstep(0.02, 0.6, g), 0.0, 1.0);
    int idx = int(uSd[i].w + 0.5);
    for (int j = 0; j < 6; j++) c[j] = mix(c[j], j == idx ? 1.0 : 0.0, alpha);
  }
  o0 = vec4(c[0], c[1], c[2], c[3]); o1 = vec4(c[4], c[5], 0.0, 0.0);
}`,

  smokeSplat: `${HEAD}
uniform sampler2D uSmoke; uniform float uAspect; uniform int uN;
uniform vec4 uSp[12]; // x, y, radius, amount
uniform vec4 uSc[12]; // linear rgb colour, stretch in w
uniform vec2 uSd[12]; // direction
out vec4 o;
void main() {
  vec4 s = texture(uSmoke, vUv);
  for (int i = 0; i < 12; i++) {
    if (i >= uN) break;
    vec2 d = (vUv - uSp[i].xy); d -= floor(d + 0.5); d *= vec2(uAspect, 1.0);
    float along = dot(d, uSd[i]); float across = dot(d, vec2(-uSd[i].y, uSd[i].x));
    float r = uSp[i].z; float st = uSc[i].w;
    float a = clamp(uSp[i].w * exp(-(along * along) / (r * r * st * st) - (across * across) / (r * r)), 0.0, 1.0);
    s = s * (1.0 - a) + vec4(uSc[i].rgb * a, a); // premultiplied "over"
  }
  o = s;
}`,

  advectSmoke: `${HEAD}
uniform sampler2D uSmoke; uniform sampler2D uVel; uniform vec2 uSimTexel; uniform float uDt; uniform float uDecay;
uniform float uTime; uniform float uTurb; uniform float uAspect; uniform float uSimH;
out vec4 o;
${STREAM}
void main() {
  vec2 vel = texture(uVel, vUv).xy;
  // Extra fine-scale curl noise: only the smoke feels it, giving wisps and filaments.
  vel += streamVel(vUv, uTime * 1.7, 3.0, uAspect) * uSimH * uTurb;
  o = texture(uSmoke, vUv - uDt * vel * uSimTexel) * uDecay;
}`,

  color: `${HEAD}
uniform sampler2D uInk0; uniform sampler2D uInk1; uniform sampler2D uSmoke;
uniform vec3 uPal[6]; uniform float uSharp; uniform float uSmokeOpacity; uniform float uGloss; uniform vec2 uTexel;
out vec4 o;
${OKLAB}
float field(vec2 uv) {
  vec4 a = texture(uInk0, uv); vec4 b = texture(uInk1, uv);
  return dot(a, vec4(0.0, 0.2, 0.4, 0.6)) + b.x * 0.8 + b.y;
}
void main() {
  vec4 a = texture(uInk0, vUv); vec4 b = texture(uInk1, vUv);
  float c[6]; c[0] = a.x; c[1] = a.y; c[2] = a.z; c[3] = a.w; c[4] = b.x; c[5] = b.y;
  float sum = 0.0;
  for (int i = 0; i < 6; i++) { c[i] = pow(max(c[i], 1e-5), uSharp); sum += c[i]; }
  // Mix in OKLCH: L and C averaged linearly, hue averaged on the unwrapped axis weighted by chroma,
  // so a blend of opposite colours travels the hue ARC (bridge) and keeps its chroma.
  float L = 0.0; float C = 0.0; float hs = 0.0; float ws = 0.0;
  for (int i = 0; i < 6; i++) {
    float w = c[i] / sum; vec3 p = uPal[i];
    L += w * p.x; C += w * p.y; hs += w * p.y * p.z; ws += w * p.y;
  }
  float h = ws > 1e-5 ? hs / ws : uPal[0].z;
  vec3 rgb = lchToLinear(L, C, h);
  if (uGloss > 0.001) {
    float f0 = field(vUv);
    vec2 g = vec2(field(vUv + vec2(uTexel.x, 0.0)) - f0, field(vUv + vec2(0.0, uTexel.y)) - f0) / uTexel;
    vec3 n = normalize(vec3(-g * 0.004, 1.0));
    rgb += pow(max(dot(n, normalize(vec3(-0.45, 0.55, 0.7))), 0.0), 38.0) * uGloss * 0.5;
  }
  vec4 s = texture(uSmoke, vUv);
  rgb = rgb * (1.0 - s.a * uSmokeOpacity) + s.rgb * uSmokeOpacity;
  o = vec4(rgb, 1.0);
}`,

  // Dual Kawase downsample (5 taps) and upsample (8 taps) -> glass-smooth blur with no boxes.
  blurDown: `${HEAD}
uniform sampler2D uTex; uniform vec2 uHalfPixel; out vec4 o;
void main() {
  vec4 s = texture(uTex, vUv) * 4.0;
  s += texture(uTex, vUv - uHalfPixel); s += texture(uTex, vUv + uHalfPixel);
  s += texture(uTex, vUv + vec2(uHalfPixel.x, -uHalfPixel.y)); s += texture(uTex, vUv - vec2(uHalfPixel.x, -uHalfPixel.y));
  o = s / 8.0;
}`,

  // Pyramid blend: U_k = mix(D_k, upsample(U_k+1)). Sum of growing kernels = heavy-tailed, glassy falloff.
  blurUp: `${HEAD}
uniform sampler2D uSmall; uniform sampler2D uBig; uniform vec2 uHalfPixel; uniform float uBlend; out vec4 o;
void main() {
  vec2 h = uHalfPixel;
  vec4 s = texture(uSmall, vUv + vec2(-h.x * 2.0, 0.0));
  s += texture(uSmall, vUv + vec2(-h.x, h.y)) * 2.0; s += texture(uSmall, vUv + vec2(0.0, h.y * 2.0));
  s += texture(uSmall, vUv + vec2(h.x, h.y)) * 2.0;  s += texture(uSmall, vUv + vec2(h.x * 2.0, 0.0));
  s += texture(uSmall, vUv + vec2(h.x, -h.y)) * 2.0; s += texture(uSmall, vUv + vec2(0.0, -h.y * 2.0));
  s += texture(uSmall, vUv + vec2(-h.x, -h.y)) * 2.0;
  o = mix(texture(uBig, vUv), s / 12.0, uBlend);
}`,

  // Blur-level mix at simulation resolution (linear light). Runs once per simulation tick.
  compose: `${HEAD}
uniform sampler2D uA; uniform sampler2D uB; uniform vec2 uTexA; uniform vec2 uTexB; uniform float uMix; out vec4 o;
${COMMON_SAMPLE}
void main() { o = vec4(mix(smoothSample(uA, vUv, uTexA), smoothSample(uB, vUv, uTexB), uMix), 1.0); }`,

  // Display pass, every refresh: motion-compensated interpolation between the two latest ticks.
  // Both frames are warped along the velocity field toward the in-between instant, then cross-faded,
  // so a 30 Hz simulation looks continuous at 60/120/144 Hz.
  present: `${HEAD}
uniform sampler2D uPrev; uniform sampler2D uCurr; uniform sampler2D uVel; uniform sampler2D uBlue;
uniform vec2 uSimTexel; uniform float uDt; uniform float uAlpha; uniform float uFrame; uniform float uDither; uniform float uVignette;
out vec4 o;
vec3 encodeSrgb(vec3 c) { return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c)); }
void main() {
  vec2 d = texture(uVel, vUv).xy * uDt * uSimTexel;
  vec3 a = texture(uPrev, vUv - d * uAlpha).rgb;
  vec3 b = texture(uCurr, vUv + d * (1.0 - uAlpha)).rgb;
  vec3 rgb = mix(a, b, uAlpha);
  vec2 q = vUv - 0.5;
  rgb *= 1.0 - uVignette * dot(q, q) * 1.6;
  vec3 srgb = encodeSrgb(clamp(rgb, 0.0, 1.0));
  // Temporal blue-noise dither (triangular PDF, golden-ratio animated) removes 8-bit banding.
  float n = texture(uBlue, gl_FragCoord.xy / 64.0).r;
  n = fract(n + uFrame * 0.61803398875);
  float t = n * 2.0 - 1.0; t = sign(t) * (1.0 - sqrt(1.0 - abs(t)));
  o = vec4(srgb + uDither * t / 255.0, 1.0);
}`,

  // Lyric-contrast probe: the composed frame shrunk to a tiny target and read back asynchronously.
  probe: `${HEAD}
uniform sampler2D uTex; out vec4 o;
void main() { o = vec4(texture(uTex, vUv).rgb, 1.0); }`,

  // Average concentrations over a coarse grid (palette governor statistics).
  stats: `${HEAD}
uniform sampler2D uTex; uniform vec2 uCells; out vec4 o;
void main() {
  vec4 acc = vec4(0.0);
  vec2 cell = floor(gl_FragCoord.xy);
  for (int j = 0; j < 5; j++) for (int i = 0; i < 5; i++) {
    acc += texture(uTex, (cell + (vec2(float(i), float(j)) + 0.5) / 5.0) / uCells);
  }
  o = acc / 25.0;
}`,
};

export const BLUR_LEVELS = 5;
export const INK_SPLAT_MAX = 8;
export const SMOKE_SPLAT_MAX = 12;
export const MOMENTUM_SPLAT_MAX = 16;
export const VORTEX_MAX = 16;
