#version 300 es
// One direction of a 9-tap Gaussian in 5 linear fetches. The first pass also
// keeps only the bright parts.
precision highp float;
uniform sampler2D uSource;
uniform vec2 uSize; // of the target
uniform vec2 uStep; // one tap, in texture coordinates
uniform float uThreshold;
out vec4 outColor;

vec3 tap(vec2 uv) {
    return max(texture(uSource, uv).rgb - uThreshold, 0.0);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    vec3 c = tap(uv) * 0.2270270;
    c += (tap(uv + uStep * 1.3846154) + tap(uv - uStep * 1.3846154)) * 0.3162162;
    c += (tap(uv + uStep * 3.2307692) + tap(uv - uStep * 3.2307692)) * 0.0702703;
    outColor = vec4(c, 1.0);
}
