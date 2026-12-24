#version 300 es
// A flight down the central bore of a three-dimensional Menger sponge.
precision highp float;

uniform vec2 uSize;
uniform float uTime;
uniform float uSeed;
uniform float uBeat;
uniform float uLevel;
uniform float uBass;
uniform float uProgress;
uniform float uText;
uniform vec3 uA;
uniform vec3 uB;
out vec4 outColor;

const float FAR = 24.0;
const float CELL = 6.0;
const float PERIOD = 8.0 * CELL;
const float TWIST = 6.283185307 / PERIOD;

// A Menger sponge removes three intersecting shafts at every scale.
// Repeating the cell along z joins its central shafts into an open passage.
// Return the distance to solid material and the scale of the visible cut.
vec2 sponge(vec3 p) {
    float angle = TWIST * p.z + uSeed * 1.57;
    float c = cos(angle), s = sin(angle);
    p.xy = mat2(c, s, -s, c) * p.xy;
    vec2 hit = vec2(-CELL, 0.0);
    float size = CELL;
    for (int i = 0; i < 4; i++) {
        vec3 q = abs(mod(p + size * 0.5, size) - size * 0.5);
        // The two smallest coordinates give the nearest shaft. Round
        // its corners and blend the joints between successive scales.
        float lo = min(q.x, min(q.y, q.z));
        float mid = min(max(q.x, q.y), min(max(q.y, q.z), max(q.z, q.x)));
        vec2 edge = vec2(lo, mid) - 0.15 * size;
        float d = 0.045 * size - (length(max(edge, 0.0)) + min(edge.y, 0.0));
        float bevel = 0.055 * size;
        float h = clamp(0.5 + 0.5 * (d - hit.x) / bevel, 0.0, 1.0);
        hit = mix(hit, vec2(d, float(i)), h);
        hit.x += bevel * h * (1.0 - h);
        size /= 3.0;
    }
    return hit;
}

vec3 shade(vec3 p, vec3 ray, float t, float scale, float pixel) {
    // Tetrahedral gradient, filtered over the pixel footprint.
    vec2 k = vec2(1.0, -1.0);
    float e = max(0.002, pixel * 0.75);
    vec3 n = normalize(k.xyy * sponge(p + k.xyy * e).x
                     + k.yyx * sponge(p + k.yyx * e).x
                     + k.yxy * sponge(p + k.yxy * e).x
                     + k.xxx * sponge(p + k.xxx * e).x + 1e-6);
    float ao = clamp(0.45 * sponge(p + n * 0.09).x / 0.09
                   + 0.55 * sponge(p + n * 0.4).x / 0.4, 0.0, 1.0);
    vec3 light = normalize(vec3(-p.xy, 1.35));
    float diffuse = max(0.0, dot(n, light));
    float rim = pow(1.0 - clamp(dot(n, -ray), 0.0, 1.0), 3.0);
    float glint = pow(max(0.0, dot(reflect(ray, n), light)), 18.0);
    float pulse = uBeat * uBeat;
    float phase = 0.5 + 0.5 * sin(p.z * TWIST * 4.0 + scale * 1.6 + uSeed * 6.28);
    vec3 dye = mix(uA, uB, mix(phase, 0.9, 0.4 * pulse));
    vec3 color = dye * (0.06 + 0.42 * diffuse + 0.38 * rim) * (0.18 + 0.82 * ao);
    color += mix(dye, vec3(1.0), 0.48) * (0.44 * glint + 0.22 * rim) * ao;
    // Pick out the receding layers with a contrasting filament at each joint.
    float seam = abs(fract(scale) - 0.5);
    color += mix(uB, uA, phase) * exp(-12.0 * seam * seam) * (0.34 + 0.66 * ao);
    return color * (0.68 + 0.26 * uLevel + 0.24 * uBass + 1.04 * pulse);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    vec2 screen = (gl_FragCoord.xy - 0.5 * uSize) / uSize.y;
    vec3 eye = vec3(0.0, 0.0, mod(uTime * 0.85, PERIOD));
    vec3 ray = normalize(vec3(screen * 1.55, 1.0));
    // Skip empty space inside the guaranteed central bore.
    float t = (CELL * 0.195) / max(length(ray.xy), 0.001);
    vec3 color = vec3(0.0);
    for (int i = 0; i < 80 && t < FAR; i++) {
        vec3 p = eye + t * ray;
        vec2 hit = sponge(p);
        float pixel = t * 1.55 / uSize.y;
        if (hit.x < pixel * 0.48) {
            color = shade(p, ray, t, hit.y, pixel);
            break;
        }
        // The twist stretches the distance field farther from the axis.
        t += hit.x / (1.0 + TWIST * length(p.xy));
    }
    float fog = exp(-0.010 * t * t);
    color = color * fog + mix(uA, uB, 0.45) * (0.04 + 0.05 * uBeat) * (1.0 - fog);

    vec2 middle = (uv - vec2(0.5, 0.55)) / vec2(0.7, 0.26);
    color *= mix(1.0, 0.09, uText * (1.0 - smoothstep(0.02, 1.55, dot(middle, middle))));
    color *= 1.0 - 0.65 * dot(uv - 0.5, uv - 0.5);
    color = 1.0 - exp(-color * 1.6);
    if (uProgress > 0.0 && gl_FragCoord.y > uSize.y * (1.0 - 4.0 / 1080.0)) {
        color = mix(color, uv.x < uProgress ? mix(uA, uB, uv.x) : vec3(0.35), uv.x < uProgress ? 0.9 : 0.25);
    }
    outColor = vec4(color, 1.0);
}
