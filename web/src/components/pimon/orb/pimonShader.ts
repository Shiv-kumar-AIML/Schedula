// Pimon's glass body (the character, D31): a soft jelly-glass look — mint at the upper left
// fading to lavender and pink at the lower right, a lighter core like light passing through,
// a white edge and glossy window highlights. The body, arms and feet share one set of colour
// uniforms that PimonOrb eases toward the current mood; `uLimb` makes arms and feet a little
// paler, like the reference.

export const glassVertexShader = /* glsl */ `
varying vec3 vNormal;
varying vec3 vViewDir;

void main() {
  vec4 world = modelMatrix * vec4(position, 1.0);
  vNormal = normalize(mat3(modelMatrix) * normal);
  vViewDir = normalize(cameraPosition - world.xyz);
  gl_Position = projectionMatrix * viewMatrix * world;
}
`

export const glassFragmentShader = /* glsl */ `
uniform vec3 uTop;      // upper-left colour (mint / cyan)
uniform vec3 uBottom;   // lower-right colour (lavender)
uniform vec3 uBlush;    // pink that shows at the bottom right
uniform vec3 uRim;      // edge light
uniform float uGlow;    // 0..1, how bright the edge is
uniform float uLimb;    // 0 body, 1 arms and feet
varying vec3 vNormal;
varying vec3 vViewDir;

void main() {
  vec3 n = normalize(vNormal);
  vec3 v = normalize(vViewDir);
  float facing = clamp(dot(n, v), 0.0, 1.0);
  float edge = 1.0 - facing;

  // Diagonal gradient: mint up-left, lavender down-right, a touch of pink at the very bottom.
  float g = clamp(0.5 - 0.5 * n.y + 0.32 * n.x, 0.0, 1.0);
  vec3 base = mix(uTop, uBottom, smoothstep(0.12, 0.88, g));
  base = mix(base, uBlush, smoothstep(0.62, 1.0, g) * 0.28);
  base = mix(base, uBottom, uLimb * 0.45);

  // Glass: a lighter core, a more saturated band just inside the edge, then a white rim.
  vec3 color = mix(base, vec3(1.0), 0.16 * pow(facing, 2.0) + uLimb * 0.12);
  color = mix(color, base * 0.88, smoothstep(0.35, 0.8, edge) * 0.6);
  color = mix(color, uRim, pow(edge, 3.2) * (0.55 + 0.45 * uGlow));

  // Glossy highlights: a window up-left (sharp + soft), a smaller one up-right, and a
  // bright streak along the top edge.
  vec3 k1 = normalize(vec3(-0.55, 0.65, 0.55));
  vec3 k2 = normalize(vec3(0.7, 0.45, 0.5));
  float s1 = max(dot(n, normalize(k1 + v)), 0.0);
  float s2 = max(dot(n, normalize(k2 + v)), 0.0);
  float spec = pow(s1, 70.0) * 0.95 + pow(s1, 10.0) * 0.12 + pow(s2, 90.0) * 0.6;
  spec += pow(edge, 2.0) * smoothstep(0.35, 0.95, n.y) * 0.35;
  color += vec3(spec);

  gl_FragColor = vec4(min(color, vec3(1.0)), 1.0);
  gl_FragColor = linearToOutputTexel(gl_FragColor);
}
`

// The soft shadow under Pimon's feet: a radial fade on a flat quad.
export const shadowVertexShader = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`

export const shadowFragmentShader = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
varying vec2 vUv;
void main() {
  float d = length(vUv * 2.0 - 1.0);
  float a = (1.0 - smoothstep(0.0, 1.0, d)) * uOpacity;
  gl_FragColor = linearToOutputTexel(vec4(uColor, a));
}
`
