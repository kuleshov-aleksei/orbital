#version 300 es
// The noise aurora behind the folds. It has no fine detail, so it is drawn at
// a quarter of the size and scaled up.
precision highp float;

uniform vec2 uSize; // of this target
uniform float uTime;
out vec4 outColor;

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

float fbm(vec2 p) {
    float sum = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
        sum += amp * noise(p);
        p = p * 2.03 + 17.0;
        amp *= 0.5;
    }
    return sum;
}

void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    vec2 q = vec2(uv.x * uSize.x / uSize.y, uv.y) * 1.8;
    float warp = fbm(q + vec2(uTime * 0.07, -uTime * 0.04));
    float mist = fbm(q * 1.4 + warp * 2.2 - uTime * 0.05);
    vec3 color = mix(vec3(0.012, 0.014, 0.045), vec3(0.10, 0.05, 0.22), mist)
        + vec3(0.0, 0.10, 0.13) * smoothstep(0.45, 0.8, warp) * uv.y;
    outColor = vec4(color, 1.0);
}
