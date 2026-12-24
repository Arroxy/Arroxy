// The Aurora theme's two skies, as WebGL fragment shaders: northern lights
// over water in dark, a sunny sea in light.  The far curtains' numbers make
// one look together, so none of them means much alone.
//
// All read `uRes`, the picture in pixels, and `uTime`, in seconds.  The far
// curtains cost most and are soft, so they are painted by themselves, for
// NORTHERN_LIGHTS to read as `uFar` from a coarser picture; they also read
// `uNoise`, a 256-pixel tile of random greys.

// Two authors' code is in here and in painter.ts, under the licence below:
// `hash22`, and the hash `noise` works out, are Dave Hoskins' ("Hash without
// Sine", shadertoy.com/view/4djSRW); `noise`, and how `fbm` turns and adds
// it, are Inigo Quilez's ("Noise - value - 2D", shadertoy.com/view/lsf3WH),
// and so is the distance to a rounded box ("Rounded Box - distance 2D",
// shadertoy.com/view/4llXD7).
//
// MIT License
//
// Copyright (c) 2014 David Hoskins
// Copyright (c) 2013, 2015 Inigo Quilez
//
// Permission is hereby granted, free of charge, to any person obtaining a
// copy of this software and associated documentation files (the
// "Software"), to deal in the Software without restriction, including
// without limitation the rights to use, copy, modify, merge, publish,
// distribute, sublicense, and/or sell copies of the Software, and to permit
// persons to whom the Software is furnished to do so, subject to the
// following conditions:
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL
// THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
// FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER
// DEALINGS IN THE SOFTWARE.

export const NORTHERN_LIGHTS = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform sampler2D uFar;
vec2 hash22(vec2 p) {
  vec3 v = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  v += dot(v, v.yzx + 33.33);
  return fract((v.xx + v.yz) * v.zy);
}
float starLayer(vec2 uv, float scale, float threshold, float minSize, float maxSize) {
  vec2 grid = uv * scale;
  vec2 id = floor(grid);
  vec2 cell = fract(grid);
  vec2 rnd = hash22(id);
  float present = step(threshold, rnd.x);
  vec2 center = 0.14 + hash22(id + 19.17) * 0.72;
  float size = mix(minSize, maxSize, rnd.y);
  float d = length(cell - center);
  float core = smoothstep(size, 0.0, d);
  float halo = smoothstep(size * 3.2, 0.0, d) * 0.22;
  float twinkle = 0.72 + 0.28 * sin(uTime * 1.35 + rnd.x * 80.0);
  return (core + halo) * present * twinkle;
}

vec3 stars(vec2 q) {
  vec2 uv = vec2(q.x * uRes.x / uRes.y, q.y);
  float upperSky = smoothstep(0.18, 0.44, q.y);
  float s1 = starLayer(uv + vec2(0.0, uTime * 0.002), 78.0, 0.955, 0.032, 0.07);
  float s2 = starLayer(uv * 1.43 + vec2(7.1, 2.4), 118.0, 0.976, 0.026, 0.052);
  float s3 = starLayer(uv * 2.15 + vec2(3.8, 9.6), 150.0, 0.988, 0.02, 0.04);
  vec3 tint = mix(vec3(0.52, 0.72, 1.0), vec3(0.92, 0.96, 1.0), smoothstep(0.2, 1.0, s1 + s2 + s3));
  return tint * (s1 * 0.9 + s2 * 0.62 + s3 * 0.46) * upperSky * 1.35;
}

vec4 nearAurora(vec2 q) {
  float x = q.x;
  float y = q.y;
  float drift = uTime * 0.045;

  float base = 0.32 + 0.09 * sin(x * 5.2 - 0.55 + drift) + 0.025 * sin(x * 15.0 + 1.7 - drift * 1.4);
  float upper = base + 0.36 + 0.1 * sin(x * 3.4 + 0.8 + drift * 0.6);
  float sheet = smoothstep(base - 0.015, base + 0.08, y) * (1.0 - smoothstep(upper, upper + 0.18, y));
  float height = max(y - base, 0.0);

  float warpedX = x + 0.085 * sin(y * 5.6 + x * 2.2 + drift * 2.0) + 0.035 * sin(y * 13.0 - x * 4.0);
  float broadFold = pow(0.5 + 0.5 * sin(warpedX * 15.0 - y * 4.0 + drift * 5.0), 3.4);
  float fineFold = pow(0.5 + 0.5 * sin(warpedX * 31.0 + y * 9.0 - drift * 7.0), 6.0);
  float streaks = broadFold * 0.72 + fineFold * 0.34;

  float waveY = 0.42 + 0.19 * sin((x - 0.18) * 3.15 + drift * 0.8) + 0.18 * x;
  float wave = exp(-pow((y - waveY) * 7.8, 2.0)) * smoothstep(0.05, 0.32, x) * (1.0 - smoothstep(1.0, 1.16, x));
  float ridge = exp(-pow((y - base) * 19.0, 2.0)) * (0.42 + 0.58 * sin(warpedX * 10.0 + 1.3));
  float veil = sheet * (0.035 + streaks * (0.38 + 0.32 * exp(-height * 2.4)));
  float intensity = veil + wave * 0.52 + ridge * 0.22;

  vec3 cyan = vec3(0.18, 0.92, 1.0);
  vec3 blue = vec3(0.25, 0.45, 1.0);
  vec3 violet = vec3(0.76, 0.28, 1.0);
  vec3 mint = vec3(0.56, 1.0, 0.78);
  vec3 tint = mix(cyan, blue, smoothstep(0.22, 0.6, x));
  tint = mix(tint, violet, smoothstep(0.62, 1.0, x));
  tint = mix(tint, mint, wave * smoothstep(0.18, 0.5, x) * (1.0 - smoothstep(0.62, 0.92, x)) * 0.5);

  float alpha = clamp(intensity * 0.55, 0.0, 0.72);
  return vec4(tint * intensity, alpha);
}

vec3 sky(vec3 rd) {
  float t = clamp(rd.y * 0.6 + 0.4, 0.0, 1.0);
  vec3 darkHor = vec3(0.006, 0.012, 0.035);
  vec3 darkTop = vec3(0.002, 0.005, 0.018);
  return mix(darkHor, darkTop, t);
}

vec3 farSeen(vec2 q) {
  vec4 a = texture2D(uFar, q) * 0.7;
  return sky(vec3(0.0, q.y, 1.0)) * (1.0 - a.a) + a.rgb * 0.68;
}

void main() {
  vec2 q = gl_FragCoord.xy / uRes.xy;
  vec4 near = nearAurora(q) * 0.7;
  vec3 col = farSeen(q);
  col += near.rgb * 0.34;
  vec2 mirror = vec2(q.x + sin(q.y * 62.0 + uTime * 0.22) * 0.012, 0.58 - q.y * 0.95);
  float water = smoothstep(0.02, 0.18, q.y) * (1.0 - smoothstep(0.34, 0.43, q.y));
  col += nearAurora(mirror).rgb * 0.7 * water * 0.1;
  col += stars(q) * (1.0 - near.a * 0.45);
  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

export const FAR_CURTAINS = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform sampler2D uNoise;
// Smooth noise, one read of a tile of random greys (greys in painter.ts): the picture card blends the four corners.
float soft(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return texture2D(uNoise, (i + f + 0.5) / 256.0).r;
}
vec3 band(float x) {
  vec3 cyan = vec3(0.22, 0.95, 1.0), blue = vec3(0.25, 0.45, 1.0), violet = vec3(0.70, 0.30, 1.0);
  return x < 0.5 ? mix(cyan, blue, x * 2.0) : mix(blue, violet, (x - 0.5) * 2.0);
}
// One hanging sheet of light at a point "over" its hem: how bright, and how far up its rays, in their lengths.
// Its pleats are rays that run up from the hem and lean towards one point far overhead.
vec2 sheet(float x, float lean, float own, float over, float tall, float pleated, float t) {
  float at = (x - lean * max(over, -0.05)) * 9.4;
  float wide = soft(vec2(at + 80.0, own + 2.0 * t));
  float fine = soft(vec2(at * 2.3 + 120.0, own + 7.0 - 3.0 * t));
  float ray = mix(wide, fine, 0.36);
  tall *= 0.6 + 0.8 * ray;
  // The hem hangs unevenly: in long waves, and a little lower where a ray is bright.
  over += tall * (0.17 * (ray - 0.5) + 0.46 * (soft(vec2(x * 3.1 + 60.0, own + 5.0 + t)) - 0.5));
  float up = max(over, 0.0) / tall;
  float lit = exp(-up) * smoothstep(-0.2, 0.36, over / tall);
  return vec2(lit * mix(1.0, 0.35 + 2.6 * ray * ray, pleated), up);
}
// The far curtains: sheets of light that hang over the horizon, from one high and near to one low and far. Each is
// drawn as the line of its hem and the rays that rise from there, and doubles back on itself.
vec4 farCurtains(vec2 q) {
  const int SHEETS = 6;
  float wide = (q.x - 0.5) * uRes.x / uRes.y;
  // It opens on a full sky, and starts over where the noise repeats (every speed below is a multiple of 0.1), so that
  // a window open for weeks still has a fine enough time.
  float t = mod((uTime + 13990.0) * 0.027, 2560.0);
  float light = 0.0, climb = 0.0;
  for (int k = 0; k < SHEETS; k++) {
    float back = float(k) / float(SHEETS - 1);
    float own = 11.7 * float(k) + 3.0;          // its own place in the noise
    float near = mix(1.06, 2.09, back);
    float x = wide * near + own;
    float lean = -0.4 * wide * near;
    // Where it is, from where it turns; past the turn its halves part.
    float there = soft(vec2(x * mix(1.25, 0.9, back) + 170.0 + 1.3 * t, own + 1.1 * t)) - 0.42;
    float shows = smoothstep(0.0, 0.5, there) * mix(1.4, 1.0, back);
    float parted = 0.173 * mix(1.0, 0.25, back) * sqrt(max(there, 0.0));
    float bend = soft(vec2(x * 0.8 + t, own - 0.6 * t)) - 0.5 + 0.35 * (soft(vec2(x * 2.6 - t, own + 31.0 + t)) - 0.5);
    float hem = mix(0.864, 0.083, pow(back, 0.85)) + mix(0.78, 0.2, back) * bend;
    float tall = mix(0.13, 0.055, back);
    float pleated = mix(0.74, 0.4, back);
    vec2 front = sheet(x + parted, lean, own, q.y - hem + parted, tall, pleated, t);
    float behind = parted * (0.4 + 2.6 * soft(vec2(x * 1.5 + 210.0 - t, own + 23.0 + t)));
    vec2 rear = sheet(x - parted + 40.0, lean, own + 19.0, q.y - hem - behind, tall, pleated, t);
    light += (front.x + 0.65 * rear.x) * shows;
    climb += (front.x * front.y + 0.65 * rear.x * rear.y) * shows;
  }
  climb /= light + 0.05;
  // A faint glow between them.
  light += 0.21 * soft(vec2(wide * 1.1 + t, q.y * 1.6 + 60.0 - t)) * soft(vec2(wide * 2.3 - t + 9.0 + q.y, q.y * 2.0 + 90.0));
  float shown = 1.0 - exp(-1.66 * light * smoothstep(0.03, 0.09, q.y));
  vec3 tint = band(clamp(q.x * 0.95 + 0.07 * climb, 0.0, 1.0));
  tint = mix(tint, vec3(0.55, 0.9, 1.0), 0.16 * shown * shown * shown);     // the brightest light is paler
  return vec4(tint, 1.0) * shown * 1.26;
}

void main() {
  gl_FragColor = farCurtains(gl_FragCoord.xy / uRes);
}
`;

export const SUNNY_SEA = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;

float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  // Hoskins' hash12 of the four corners at once, multiplied out so they share its work.
  vec2 x = fract(vec2(i.x, i.x + 1.0) * 0.1031);
  vec2 y = fract(vec2(i.y, i.y + 1.0) * 0.1031);
  vec4 v = (x * (x + 67.66)).xyxy + y.xxyy * (x + x + 33.33).xyxy;
  vec4 corners = fract(v * (v + v + y.xxyy - x.xyxy));
  return mix(mix(corners.x, corners.y, u.x), mix(corners.z, corners.w, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.5;
  for (int i = 0; i < 4; i++) {
    v += noise(p) * a;
    p = mat2(1.62, 1.18, -1.18, 1.62) * p;
    a *= 0.48;
  }
  return v;
}

vec2 domainWarp(vec2 p, float drift) {
  vec2 slow = vec2(
    fbm(p * 0.58 + vec2(drift * 0.045, 3.1)),
    fbm(p * 0.62 + vec2(-2.7, drift * 0.04))
  ) - 0.5;
  vec2 fine = vec2(
    fbm(p * 1.5 + slow * 1.4 + vec2(7.2, -drift * 0.055)),
    fbm(p * 1.35 + slow * 1.2 + vec2(drift * 0.06, 5.4))
  ) - 0.5;
  return p + slow * 1.1 + fine * 0.44;
}

float atmosphericHaze(vec2 q, float horizon) {
  float horizonFog = exp(-abs(q.y - horizon) * 18.0);
  float skyMist = smoothstep(horizon - 0.04, horizon + 0.32, q.y) * (1.0 - smoothstep(0.9, 1.05, q.y));
  float waterMist = (1.0 - smoothstep(horizon - 0.18, horizon + 0.04, q.y)) * smoothstep(0.08, horizon + 0.04, q.y);
  return clamp(horizonFog * 0.28 + skyMist * 0.06 + waterMist * 0.05, 0.0, 1.0);
}

vec2 sunPosition() {
  return vec2(0.67, 0.72);
}

float sunDisc(vec2 q, float aspect) {
  vec2 p = q - sunPosition();
  p.x *= aspect;
  return smoothstep(0.085, 0.0, length(p));
}

float sunRays(vec2 q, float aspect, float cloudMask) {
  vec2 p = q - sunPosition();
  p.x *= aspect;
  float d = length(p);
  float angle = atan(p.y, p.x);
  float spokes = 0.62 + 0.38 * sin(angle * 9.0 + fbm(p * 3.2 + uTime * 0.015) * 3.1);
  float radial = exp(-d * 2.8) * smoothstep(0.05, 0.64, d);
  float downward = smoothstep(0.72, 0.12, q.y);
  float drop = max(sunPosition().y - q.y, 0.0);
  float shaftA = exp(-pow((p.x + drop * 0.2) * 4.2, 2.0));
  float shaftB = exp(-pow((p.x - drop * 0.34) * 5.4, 2.0));
  float shaftC = exp(-pow((p.x + drop * 0.55) * 6.2, 2.0));
  float rayBreakup = 0.62 + fbm(p * vec2(5.2, 2.6) + vec2(uTime * 0.012, 4.2)) * 0.38;
  float shafts = (shaftA * 0.46 + shaftB * 0.36 + shaftC * 0.24) * smoothstep(0.02, 0.54, drop) * (1.0 - smoothstep(0.66, 0.9, drop));
  return (radial * spokes * 0.84 + shafts * rayBreakup * 1.45) * downward * (1.0 - cloudMask * 0.22);
}

float cloudPuff(vec2 q, vec2 center, vec2 scale, float seed) {
  vec2 p = (q - center) * scale;
  float core = exp(-dot(p, p));
  float ragged = fbm(p * 2.1 + vec2(seed, seed * 1.7));
  float shadow = exp(-dot(p + vec2(0.12, -0.16), p + vec2(0.12, -0.16)) * 0.74);
  return smoothstep(0.22, 0.66, core * (0.8 + ragged * 0.52) + shadow * 0.18);
}

float cloudVolume(vec2 q, float aspect, float horizon, float drift) {
  vec2 uv = vec2((q.x - 0.5) * aspect + 0.5, q.y);
  vec2 warped = domainWarp(uv * vec2(2.1, 1.35) + vec2(drift * 0.012, -drift * 0.007), drift);
  float base = fbm(warped * vec2(1.25, 1.65) + vec2(0.0, 2.4));
  float body = fbm(warped * vec2(2.15, 2.45) + vec2(5.4, -1.6));
  float edge = fbm(warped * vec2(4.5, 4.2) + vec2(-3.3, 7.1));
  float mass = smoothstep(0.42, 0.66, base * 0.74 + body * 0.34 + edge * 0.14);
  float cloudShelf = smoothstep(horizon + 0.12, horizon + 0.34, q.y) * (1.0 - smoothstep(0.9, 1.04, q.y));
  float cumulus = cloudPuff(q, vec2(0.22, 0.78), vec2(4.1, 11.0), 2.1);
  cumulus += cloudPuff(q, vec2(0.38, 0.74), vec2(3.2, 9.0), 5.7) * 0.82;
  cumulus += cloudPuff(q, vec2(0.77, 0.78), vec2(3.5, 10.0), 8.4) * 0.74;
  cumulus += cloudPuff(q, vec2(0.92, 0.7), vec2(5.2, 14.0), 11.9) * 0.62;
  float cumulusBand = smoothstep(horizon + 0.16, horizon + 0.46, q.y) * (1.0 - smoothstep(0.96, 1.05, q.y));
  float sunBreak = 1.0 - sunDisc(q, aspect) * 0.72;
  return clamp(max(mass * cloudShelf, cumulus * cumulusBand) * sunBreak, 0.0, 1.0);
}

float waveLayer(vec2 p, vec2 direction, float frequency, float speed, float weight) {
  return sin(dot(p, normalize(direction)) * frequency + uTime * speed) * weight;
}

float oceanSwells(vec2 p, float depth) {
  vec2 warped = domainWarp(p * vec2(0.48, 0.34) + vec2(uTime * 0.018, -uTime * 0.014), uTime);
  float broad = waveLayer(warped, vec2(1.0, 0.24), 2.8, -0.22, 0.38);
  broad += waveLayer(warped + vec2(4.3, 1.2), vec2(-0.64, 1.0), 3.6, 0.17, 0.3);
  float mid = waveLayer(warped * vec2(1.34, 1.0) + vec2(1.8, -2.0), vec2(0.8, 1.0), 7.2, -0.4, 0.16);
  mid += waveLayer(warped * vec2(1.2, 1.25) + vec2(-2.6, 3.9), vec2(-1.0, 0.58), 9.0, 0.34, 0.14);
  float chop = fbm(warped * 3.35 + vec2(0.0, uTime * 0.045)) - 0.5;
  float distanceFade = smoothstep(0.02, 0.82, depth);
  return (broad + mid * distanceFade + chop * 0.16 * distanceFade) * (0.5 + depth * 0.62);
}

// Also hands back the swell height at p, which the normal needs anyway.
vec3 seaNormal(vec2 p, float depth, out float h) {
  float e = mix(0.042, 0.014, smoothstep(0.0, 1.0, depth));
  h = oceanSwells(p, depth);
  float hx = oceanSwells(p + vec2(e, 0.0), depth) - h;
  float hy = oceanSwells(p + vec2(0.0, e), depth) - h;
  return normalize(vec3(-hx * 1.55, 0.58, -hy * 2.05));
}

float foamCrests(vec2 seaUv, float depth, float height, float slope, float easedDepth) {
  vec2 crestUv = domainWarp(seaUv * vec2(0.8, 0.5) + vec2(uTime * 0.012, -uTime * 0.022), uTime);
  float perspectiveFrequency = mix(13.0, 4.6, easedDepth);
  float crestA = pow(max(0.0, 0.5 + 0.5 * sin(dot(crestUv, normalize(vec2(1.0, 0.22))) * perspectiveFrequency - uTime * 0.36)), 8.0);
  float crestB = pow(max(0.0, 0.5 + 0.5 * sin(dot(crestUv, normalize(vec2(-0.72, 1.0))) * (perspectiveFrequency * 0.82) + uTime * 0.28)), 7.0);
  float breakup = 0.36 + fbm(crestUv * 1.72 + vec2(4.0, -1.7)) * 0.72;
  float heightCrest = smoothstep(0.08, 0.66, height + slope * 0.82);
  float woven = max(crestA * 0.76, crestB * 0.58) * breakup;
  woven = max(woven, heightCrest * 0.58);
  woven *= smoothstep(0.04, 0.9, depth) * (1.0 - smoothstep(0.97, 1.08, depth));
  return woven;
}

vec3 skyColor(vec2 q, float cloudMask, float horizon, float aspect) {
  vec3 horizonTint = vec3(0.84, 0.96, 1.0);
  vec3 upper = vec3(0.62, 0.82, 0.97);
  vec3 zenith = vec3(0.43, 0.68, 0.93);
  float skyRise = smoothstep(horizon + 0.05, 1.0, q.y);
  vec3 sky = mix(horizonTint, upper, skyRise);
  sky = mix(sky, zenith, smoothstep(0.72, 1.05, q.y) * 0.42);

  float disc = sunDisc(q, aspect);
  float rays = sunRays(q, aspect, cloudMask);
  sky += vec3(1.0, 0.82, 0.46) * rays * 0.9;
  sky = mix(sky, vec3(1.0, 0.95, 0.72), disc * 0.92);
  sky += vec3(1.0, 0.88, 0.5) * exp(-length((q - sunPosition()) * vec2(aspect, 1.0)) * 7.0) * 0.3;

  vec3 cloudLight = vec3(0.98, 1.0, 0.98);
  vec3 cloudShade = vec3(0.45, 0.64, 0.82);
  float cloudEdge = smoothstep(0.04, 0.7, cloudMask);
  vec3 clouds = mix(cloudShade, cloudLight, smoothstep(0.18, 0.86, q.y) * 0.68 + disc * 0.2);
  sky = mix(sky, clouds, cloudEdge * 0.86);

  return sky;
}

vec3 waterColor(vec2 q, float aspect, float horizon, float haze) {
  float depth = clamp((horizon - q.y) / horizon, 0.0, 1.0);
  float easedDepth = smoothstep(0.0, 1.0, depth);
  float projectedY = depth * depth * 8.4 + depth * 1.55;
  vec2 seaUv = vec2((q.x - 0.5) * aspect * mix(7.2, 2.35, easedDepth), projectedY);

  float height;
  vec3 n = seaNormal(seaUv, depth, height);
  vec3 lightDir = normalize(vec3(-0.42, 0.82, 0.38));
  vec3 viewDir = normalize(vec3(0.0, 0.42, 0.9));
  float facing = clamp(dot(n, lightDir), 0.0, 1.0);
  float spec = pow(max(dot(reflect(-lightDir, n), viewDir), 0.0), mix(28.0, 78.0, depth));
  float fresnel = pow(1.0 - clamp(dot(n, viewDir), 0.0, 1.0), 2.0);
  float slope = clamp(length(n.xz), 0.0, 1.0);

  vec3 shallow = vec3(0.42, 0.78, 0.88);
  vec3 deep = vec3(0.03, 0.25, 0.44);
  vec3 water = mix(shallow, deep, smoothstep(0.04, 1.0, easedDepth));

  float reflectedClouds = fbm(domainWarp(seaUv * vec2(0.18, 0.12) + vec2(0.0, uTime * 0.01), uTime));
  water = mix(water, vec3(0.72, 0.91, 0.98), reflectedClouds * (0.18 + fresnel * 0.22) * (1.0 - easedDepth * 0.55));
  water += vec3(0.08, 0.2, 0.3) * facing * 0.32;

  float foam = foamCrests(seaUv, depth, height, slope, easedDepth);
  float trough = smoothstep(0.18, 0.9, slope) * (1.0 - foam * 0.5) * smoothstep(0.08, 0.95, depth);
  water -= vec3(0.03, 0.08, 0.12) * trough * 1.15;
  water += vec3(0.7, 0.96, 1.0) * foam * (0.3 + 0.2 * depth);
  water += vec3(0.82, 0.94, 1.0) * spec * (0.44 + depth * 0.58);

  float sunColumn = exp(-abs(q.x - sunPosition().x) * 11.0) * smoothstep(0.02, 0.52, depth) * (1.0 - smoothstep(0.82, 1.02, depth));
  float sparkle = pow(max(0.0, sin(seaUv.y * 9.5 + seaUv.x * 2.4 - uTime * 0.5)), 8.0) * foam;
  water += vec3(1.0, 0.86, 0.52) * sunColumn * (0.11 + sparkle * 0.3);

  float brandGlint = exp(-abs(q.x - 0.58) * 8.0) * smoothstep(0.02, 0.34, depth) * (1.0 - smoothstep(0.62, 1.0, depth));
  water += vec3(0.08, 0.18, 0.42) * brandGlint * spec * 0.36;
  water = mix(water, vec3(0.78, 0.94, 1.0), haze * 0.08);
  return water;
}

void main() {
  vec2 q = gl_FragCoord.xy / uRes.xy;
  float aspect = uRes.x / uRes.y;
  float horizon = 0.45;
  float haze = atmosphericHaze(q, horizon);

  // Sky and sea are each worked out only where they show: both are costly, and
  // only the band around the horizon blends the two.
  float waterMask = 1.0 - smoothstep(horizon - 0.075, horizon + 0.055, q.y);
  vec3 sky = vec3(0.0);
  vec3 water = vec3(0.0);
  if (waterMask < 1.0) {
    float clouds = cloudVolume(q, aspect, horizon, uTime);
    sky = skyColor(q, clouds, horizon, aspect);
  }
  if (waterMask > 0.0) water = waterColor(q, aspect, horizon, haze);

  vec3 horizonLight = vec3(0.82, 0.96, 1.0) * haze * 0.24;
  vec3 col = mix(sky, water, waterMask);
  col = mix(col, vec3(0.84, 0.96, 1.0), haze * 0.08) + horizonLight;

  float vignette = smoothstep(0.55, 1.05, length((q - vec2(0.5, 0.52)) * vec2(0.86, 0.68)));
  col = mix(col, col * vec3(0.87, 0.94, 1.02), vignette * 0.14);
  col += vec3(0.08, 0.02, 0.15) * smoothstep(0.56, 1.0, q.x) * smoothstep(0.16, 0.92, q.y) * 0.026;

  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;
