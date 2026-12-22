#version 300 es
// The stage's light: beams from above through drifting haze. Soft everywhere,
// so it is drawn at a quarter of the size.
precision highp float;

uniform vec2 uSize; // of this target
uniform float uTime;
uniform float uSeed;
uniform float uBeat;
uniform float uLevel;
uniform float uBass;
uniform float uNewestRow;
uniform vec3 uA;
uniform vec3 uB;
uniform sampler2D uSpectrum;
out vec4 outColor;

const int BEAMS = 7;

float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x),
               mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}

float haze(vec2 p) {
    float sum = 0.0;
    float amp = 0.55;
    for (int i = 0; i < 3; i++) {
        sum += amp * noise(p);
        p = p * 2.1 + 13.0;
        amp *= 0.5;
    }
    return sum;
}

void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    float aspect = uSize.x / uSize.y;
    vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
    vec2 drift = vec2(uTime * 0.05, -uTime * 0.07);
    float fog = 0.25 + 1.3 * haze(p * vec2(1.7, 2.4) + drift);

    vec3 color = mix(vec3(0.008, 0.009, 0.02), uA * 0.05, uv.y);
    for (int i = 0; i < BEAMS; i++) {
        float n = float(i - BEAMS / 2) / float(BEAMS / 2);
        float turn = uSeed * 6.28 + float(i) * 2.1;
        float angle = -n * 0.16 + (0.24 + 0.16 * uLevel) * sin(uTime * (0.23 + 0.045 * float(i)) + turn);
        vec2 axis = vec2(sin(angle), -cos(angle));
        vec2 d = p - vec2(n * aspect * 0.46, 1.06);
        float along = dot(d, axis);
        float across = dot(d, vec2(-axis.y, axis.x));
        float width = 0.012 + max(along, 0.0) * 0.085;
        // Each beam listens to its own part of the spectrum.
        float power = texture(uSpectrum, vec2((float(i) * 7.0 + 4.0) / 64.0, uNewestRow)).r;
        float shape = exp(-2.0 * across * across / (width * width)) * smoothstep(0.0, 0.08, along) * exp(-along * 0.55);
        vec3 tint = mix(uA, uB, 0.5 + 0.5 * sin(turn * 1.7));
        color += tint * shape * fog * (0.30 + 1.7 * power * power + 0.7 * uBeat * uLevel);
    }
    // The hall below, lit from the floor.
    color += mix(uA, uB, uv.x) * fog * exp(-uv.y * 6.0) * (0.22 + 0.7 * uBass + 0.35 * uBeat);
    // The haze itself catches some of it.
    color += mix(uB, uA, uv.y) * fog * fog * (0.018 + 0.05 * uLevel);
    outColor = vec4(color, 1.0);
}
