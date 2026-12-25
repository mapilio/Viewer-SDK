// A triangle covers the screen, and every pixel looks up the direction it shows in the picture. core/math holds the
// same formulas for the CPU: change both or none.
//
// There is a program with and without each of two parts, because a GPU in software pays for a part also where it is
// not used. FLAT: one of the images is a flat photo. SECOND: another image takes the place of the first.

export const vertexShader = /* glsl */ `#version 300 es
layout(location = 0) in vec2 aPoint;
out vec2 vPoint;
void main() {
  vPoint = aPoint;
  gl_Position = vec4(aPoint, 0, 1);
}`;

export const fragmentShader = /* glsl */ `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2DArray;
precision highp usampler2D;
const float PI = 3.141592653589793;
in vec2 vPoint;
out vec4 color;
// Two images: the one on screen and the one that takes its place.
uniform float uMix;
uniform vec3 uLens[2];     // half the width and height of the view at distance 1, and how far it leans to the planet
uniform mat3 uView[2];     // view space to the frame of the image
uniform vec4 uCamera[2];   // pinhole: width and height of the picture at distance 1, k1, k2; panorama: 0
uniform float uLimit[2];   // square of the radius up to which the distortion rises
uniform sampler2D uBase[2];
// A walk: the camera is on its way between the places of the two images.
uniform vec3 uFrom[2];     // from the place of the image to the camera
uniform vec3 uUp[2];
uniform vec2 uFar;         // camera height, radius of the far sphere; 0 when there is no walk
uniform vec4 uHidden;      // elevation in radians below which the carrier hides the ground, per image; how much that
                           // counts, and how much the end of a flat photo does that is seen at rest
// Tiles of the first image.
uniform sampler2DArray uTiles;
uniform usampler2D uPages; // per cell of the finest level: layer + 1 or 0, and how many levels coarser the tile is
uniform vec2 uGrid;        // size of the finest level in tiles
uniform vec2 uTexel;       // size of a tile pixel

vec3 ray(vec3 lens) {
  vec2 p = vPoint * lens.xy;
  float d = lens.z + 1., k = dot(p, p) / (d * d);
  float c = (-k * lens.z + sqrt(max(0., 1. + k * (1. - lens.z * lens.z)))) / (1. + k);
  return vec3(p * (lens.z + c) / d, c);
}

#ifdef SECOND
// Direction from the place of an image to what the camera sees: the ground, or a sphere around the point below the
// image where that is nearer.
vec3 reach(vec3 v, vec3 from, vec3 up) {
  if (uFar.y == 0.) return v;
  vec3 o = from + uFar.x * up;
  float b = dot(o, v), down = dot(v, up), t = sqrt(max(0., b * b - dot(o, o) + uFar.y * uFar.y)) - b;
  if (down < 0.) t = min(t, -dot(o, up) / down);
  return normalize(from + max(t, 0.) * v);
}

// 1 where the carrier hides what is in this direction.
float hides(vec3 v, vec3 up, float below) {
  return 1. - smoothstep(below - .03, below + .05, asin(clamp(dot(v, up), -1., 1.)));
}

// The share of the second image. Where only one of them has something to show, that one is seen.
float favour(float part, float lacksA, float lacksB, float much) {
  return mix(part * (1. - lacksB * (1. - lacksA) * much), 1., lacksA * (1. - lacksB) * much);
}

#endif

#ifdef FLAT
// Where a direction lies in a flat photo.
vec2 spot(int i, vec3 v) {
  vec4 camera = uCamera[i];
  vec2 n = v.xy / max(v.z, 1e-6);
  float r = max(dot(n, n), 1e-12), s = min(r, uLimit[i]);
  n *= sqrt(s / r) * (1. + s * (camera.z + s * camera.w)) / camera.xy;
  return vec2(.5 + n.x, .5 - n.y);
}

// What is beside a flat photo: its own edge mirrored, out of focus and dark, the more so the farther out.
vec3 beside(sampler2D base, vec2 uv, float ahead) {
  vec2 size = vec2(textureSize(base, 0));
  float off = length(max(abs(uv - .5) - .5, 0.)), blur = smoothstep(0., .1, off);
  float level = log2(max(size.x, size.y)) - mix(8., 4.6, blur);
  vec3 sum = vec3(0);
  for (float i = .5; i < 4.; i++) {
    vec2 at = uv + sqrt(i / 4.) * mix(.014, .09, blur) * vec2(cos(i * 2.4), sin(i * 2.4) * size.x / size.y);
    sum += textureLod(base, 1. - abs(1. - mod(at, 2.)), level).rgb / 4.;
  }
  sum = mix(sum, vec3(dot(sum, vec3(.2126, .7152, .0722))), .65);
  return mix(vec3(.039, .055, .086), sum, mix(.34, .09, smoothstep(0., .3, off)) * smoothstep(.02, .3, ahead));
}
#endif

#if defined(FLAT) && defined(SECOND)
// How much it counts that a flat photo has nothing in a direction in which it has nothing at rest either.
float beyond(int i, vec3 v) {
  vec2 off = abs(spot(i, v) - .5);
  return max(off.x, off.y) > .5 ? uHidden.w : 1.;
}
#endif

// The colour in a direction, and whether the picture reaches that far.
vec4 look(int i, sampler2D base, vec3 v) {
  vec2 uv;
  float inside = 1., pole = 1.;
#ifdef FLAT
  bool isFlat = uCamera[i].x > 0.;
  if (isFlat) uv = spot(i, v);
  else
#else
  const bool isFlat = false;
#endif
  {
    uv = vec2(atan(v.x, v.z) / (2. * PI) + .5, acos(clamp(v.y, -1., 1.)) / PI);
    pole = sin(PI * uv.y);
  }
  // Change of uv from pixel to pixel. At the seam of a panorama u jumps by 1, which is no change, and next to a pole
  // it turns faster than the picture does.
  vec4 d = vec4(dFdx(uv), dFdy(uv));
#ifdef FLAT
  if (isFlat) {
    vec2 edge = min(uv, 1. - uv) / max(abs(d.xy) + abs(d.zw), 1e-6);
    inside = clamp(min(edge.x, edge.y) + .5, 0., 1.) * step(1e-6, v.z);
  } else
#endif
  d.xz = (d.xz - floor(d.xz + .5)) * pole;
  vec3 c;
  vec2 cell = min(clamp(uv, 0., 1.) * uGrid, uGrid - 1e-3);
  uvec2 page = i == 0 ? texelFetch(uPages, ivec2(cell), 0).rg : uvec2(0);
  if (page.r > 0u) {
    float coarser = float(page.g), scale = exp2(-coarser);
    // So many pixels of the finest level lie in one of the screen: fewer towards the edges of a flat view, and more
    // towards the poles of a panorama, where its rows are stretched. A level that is reduced just as far looks soft.
    vec2 texels = uGrid / uTexel;
    float covered = abs(d.x * d.w - d.y * d.z) * texels.x * texels.y / max(pole, .01);
    float lod = clamp(.5 * log2(max(covered, 1e-6)) - .6 - coarser, 0., 2.);
    vec2 tile = cell * scale, end = uGrid * scale - floor(tile);
    // A tile at the edge of the image fills only a part of its layer: keep the filter away from the rest.
    vec2 margin = mix(vec2(.5), vec2(1.5 * exp2(ceil(lod))), lessThan(end, vec2(1))) * uTexel;
    vec2 st = max(min(fract(tile), min(end, 1.) - margin), .5 * uTexel);
    c = textureLod(uTiles, vec3(st, page.r - 1u), lod).rgb;
  } else {
    // Reduced as little as the tiles are.
    c = textureGrad(base, uv, d.xy * .66, d.zw * .66).rgb;
  }
#ifdef FLAT
  // Its last pixels fade into what is beside it, or on the way into the other image.
  if (inside < 1.) c = mix(beside(base, uv, v.z), c, mix(inside, step(1e-3, inside), uHidden.w));
#endif
  return vec4(c, inside);
}

void main() {
  vec3 a = uView[0] * ray(uLens[0]);
#ifdef SECOND
  vec3 b = uView[1] * ray(uLens[1]);
  vec3 from = reach(a, uFrom[0], uUp[0]), to = reach(b, uFrom[1], uUp[1]);
  vec4 one = look(0, uBase[0], from), two = look(1, uBase[1], to);
  float part = uMix;
  // On the way neither image shows its carrier where the other one has the ground.
  if (uHidden.z > 0.) part = favour(part, hides(from, uUp[0], uHidden.x), hides(to, uUp[1], uHidden.y), uHidden.z);
#ifdef FLAT
  // Nor what is beside it, where the other one goes on. That comes and goes slowly where it is seen at rest as well.
  if (uFar.y > 0.) part = favour(part, (1. - one.a) * beyond(0, a), (1. - two.a) * beyond(1, b), 1.);
#endif
  color = vec4(mix(one, two, part).rgb, 1);
#else
  color = vec4(look(0, uBase[0], a).rgb, 1);
#endif
}`;
