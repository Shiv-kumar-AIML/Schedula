// Pimon's orb: an icosphere displaced by 3D simplex noise, lit with a fresnel rim.
// Colour and motion come from uniforms that PimonOrb eases toward the current mood.

// Ashima Arts / Stefan Gustavson 3D simplex noise (MIT).
const SIMPLEX_3D = /* glsl */ `
vec3 mod289(vec3 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 mod289(vec4 x) { return x - floor(x * (1.0 / 289.0)) * 289.0; }
vec4 permute(vec4 x) { return mod289(((x * 34.0) + 1.0) * x); }
vec4 taylorInvSqrt(vec4 r) { return 1.79284291400159 - 0.85373472095314 * r; }
float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);
  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);
  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);
  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;
  i = mod289(i);
  vec4 p = permute(permute(permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) + i.y + vec4(0.0, i1.y, i2.y, 1.0)) + i.x + vec4(0.0, i1.x, i2.x, 1.0));
  float n_ = 0.142857142857;
  vec3 ns = n_ * D.wyz - D.xzx;
  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);
  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);
  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);
  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));
  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;
  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);
  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x; p1 *= norm.y; p2 *= norm.z; p3 *= norm.w;
  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}
`

export const orbVertexShader = /* glsl */ `
uniform float uTime;
uniform float uAmp;
uniform float uFreq;
uniform vec3 uPointer;   // pointer direction on the sphere, w/ strength in length
varying vec3 vNormal;
varying vec3 vViewDir;
varying float vNoise;
${SIMPLEX_3D}

float field(vec3 p) {
  float n = snoise(p * uFreq + vec3(0.0, uTime * 0.6, uTime * 0.35));
  n += 0.28 * snoise(p * uFreq * 2.3 - vec3(uTime * 0.4));
  return n;
}

void main() {
  vec3 p = normalize(position);
  float n = field(p);
  // A soft swell toward the pointer: the orb leans into attention.
  float lean = pow(max(dot(p, normalize(uPointer + 1e-4)), 0.0), 6.0) * length(uPointer);
  float displacement = n * uAmp + lean * 0.12;
  vec3 displaced = p * (1.0 + displacement);

  // Recompute the normal from neighbouring displaced points.
  vec3 tangent = normalize(cross(p, abs(p.y) < 0.99 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
  vec3 bitangent = normalize(cross(p, tangent));
  float e = 0.01;
  vec3 pt = normalize(p + tangent * e);
  vec3 pb = normalize(p + bitangent * e);
  vec3 dt = pt * (1.0 + field(pt) * uAmp);
  vec3 db = pb * (1.0 + field(pb) * uAmp);
  vec3 n2 = normalize(cross(dt - displaced, db - displaced));

  vec4 world = modelMatrix * vec4(displaced, 1.0);
  vNormal = normalize(mat3(modelMatrix) * n2);
  vViewDir = normalize(cameraPosition - world.xyz);
  vNoise = n;
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

export const orbFragmentShader = /* glsl */ `
uniform vec3 uCore;
uniform vec3 uMid;
uniform vec3 uRim;
uniform vec3 uEmber;
uniform vec3 uCyan;
uniform float uWarm;   // 0..1 — how much the warm rim light shows
uniform float uGlow;
varying vec3 vNormal;
varying vec3 vViewDir;
varying float vNoise;

void main() {
  vec3 n = normalize(vNormal);
  float facing = clamp(dot(n, vViewDir), 0.0, 1.0);
  float fresnel = pow(1.0 - facing, 2.2);

  // Glass sphere (D30, the design's orb): an indigo body lit by three coloured lights —
  // indigo from the upper left, violet from the lower right, cyan from the upper right —
  // plus a soft white highlight. Noise only shifts the shading a little, so it still breathes.
  float band = smoothstep(-0.8, 0.9, vNoise);
  vec3 body = mix(uCore, uMid, 0.25 + 0.3 * band) * (0.22 + 0.28 * facing);

  float indigo = pow(max(dot(n, normalize(vec3(-0.55, 0.35, 0.75))), 0.0), 1.6);
  float violet = pow(max(dot(n, normalize(vec3(0.7, -0.6, 0.4))), 0.0), 2.2);
  float cyan = pow(max(dot(n, normalize(vec3(0.62, 0.62, 0.4))), 0.0), 3.0);
  vec3 color = body + uMid * indigo * 0.42 + uEmber * violet * (0.6 + 0.4 * uWarm) + uCyan * cyan * 0.6;
  // Shade the underside, like the design's inset shadow.
  color *= 0.6 + 0.4 * smoothstep(-1.0, 0.35, n.y);

  // Rim light in the mood's colour (cyan when searching, green when done...).
  color += uRim * fresnel * (0.22 + 0.7 * uGlow);

  // Hue-preserving soft clip: only bright values are compressed, so lights glow instead of
  // washing out and the dark body stays dark.
  float peak = max(max(color.r, color.g), color.b);
  if (peak > 0.7) color *= (0.7 + 0.3 * (1.0 - exp(-(peak - 0.7) / 0.3))) / peak;

  // The glossy highlight sits on top, after the clip, so it stays white.
  float hl = max(dot(n, normalize(vec3(-0.42, 0.5, 0.76))), 0.0);
  color += vec3(1.0) * (pow(hl, 18.0) * 0.8 + pow(hl, 5.0) * 0.08);
  gl_FragColor = vec4(min(color, vec3(1.0)), 1.0);
  // THREE.Color stores hex in linear space; convert back so the sphere is as light as the design's.
  gl_FragColor = linearToOutputTexel(gl_FragColor);
}
`

// Pimon's ring: a flat annulus around the orb, shaded in polar coordinates. An inner banded
// ring (fine grooves, brightest at the inside edge), a gap, then a thin orbit line with a
// light that travels around it — faster when Pimon is busy (uTime runs at the mood's speed).
// Drawn additively without depth writes, so the far half is hidden by the sphere and the
// near half glows over it.
export const ringVertexShader = /* glsl */ `
varying vec2 vPos;
varying float vNear;

void main() {
  vPos = position.xy;
  vec4 world = modelMatrix * vec4(position, 1.0);
  // 0 at the far side of the ring, 1 at the near side: the near side reads brighter.
  vNear = smoothstep(-1.6, 1.6, world.z);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

export const ringFragmentShader = /* glsl */ `
uniform float uTime;
uniform float uInner;
uniform float uOuter;
uniform float uGlow;
uniform float uWarm;
uniform vec3 uMid;
uniform vec3 uRim;
uniform vec3 uEmber;
varying vec2 vPos;
varying float vNear;

const float TAU = 6.28318530718;

void main() {
  float t = (length(vPos) - uInner) / (uOuter - uInner); // 0 inner edge → 1 outer edge
  float angle = atan(vPos.y, vPos.x);

  // Inner band with grooves, fading toward its outer edge.
  float band = smoothstep(0.0, 0.06, t) * (1.0 - smoothstep(0.46, 0.6, t));
  float grooves = 0.62 + 0.38 * sin(t * 95.0 + sin(t * 21.0) * 2.2);
  float shimmer = 0.85 + 0.15 * sin(angle * 3.0 + uTime * 0.8);
  band *= grooves * shimmer * mix(1.0, 0.45, t / 0.6);

  // Thin orbit line, with a travelling light and a tail behind it.
  float line = exp(-pow((t - 0.84) / 0.018, 2.0));
  float behind = mod(uTime * 1.3 - angle, TAU);
  float comet = exp(-behind * 1.5) + exp(-(TAU - behind) * 30.0);

  vec3 bandColor = mix(uRim, uMid, smoothstep(0.0, 0.6, t)) + uEmber * uWarm * 0.25;
  vec3 color = bandColor * band * (1.15 + 0.5 * uGlow) + uRim * line * (0.4 + 2.2 * comet);

  float depth = mix(0.45, 1.0, vNear);
  float alpha = clamp(band * 0.95 + line * (0.45 + comet), 0.0, 1.0) * depth;
  gl_FragColor = vec4(color * depth, alpha);
}
`
