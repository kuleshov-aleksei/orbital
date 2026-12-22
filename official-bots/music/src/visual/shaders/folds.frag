#version 300 es
// Everything about the folds that depends only on the column, worked out once
// per column instead of once per pixel. One texel per column; for fold i:
//   row i          x: height, y: 1 / length of the slope (see scene.frag)
//   row FOLDS + i  dye colour
precision highp float;
precision highp sampler2D;

uniform vec2 uSize; // of the picture
uniform float uTime;
uniform float uSeed;
uniform float uNewestRow; // texture coordinate of the latest spectrum
uniform sampler2D uSpectrum; // x: band, y: history (wraps around)
out vec4 outColor;

const float BANDS = 64.0;
const float HISTORY = 64.0;
const int FOLDS = 8;

// Cubic B-spline through the bands in two linear fetches: plain linear
// filtering would show a corner at every band.
float spectrum(float x, float row) {
    float p = x * BANDS - 0.5;
    float i = floor(p);
    float f = p - i;
    float f2 = f * f;
    float f3 = f2 * f;
    float w0 = (1.0 - f) * (1.0 - f) * (1.0 - f) / 6.0;
    float w1 = (3.0 * f3 - 6.0 * f2 + 4.0) / 6.0;
    float w3 = f3 / 6.0;
    float g0 = w0 + w1;
    float g1 = 1.0 - g0;
    float a = texture(uSpectrum, vec2((i - 0.5 + w1 / g0) / BANDS, row)).r;
    float b = texture(uSpectrum, vec2((i + 1.5 + w3 / g1) / BANDS, row)).r;
    return g0 * a + g1 * b;
}

float foldHeight(float x, float n, float row) {
    float mirrored = abs(x - 0.5) * 1.9;
    float sway = sin(x * (5.0 + n * 3.0) + uTime * (0.5 + n * 0.4) + n * 9.0);
    return 0.16 + n * 0.34 + sway * (0.03 + 0.03 * n)
        + spectrum(mirrored, row) * (0.34 - 0.18 * n);
}

vec3 palette(float t) {
    return 0.5 + 0.5 * cos(6.2832 * (vec3(0.85, 0.55, 0.35) + t * vec3(0.55, 0.6, 0.45) + uSeed * vec3(1.0, 1.0, 1.0)));
}

void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    int i = at.y % FOLDS;
    float n = float(i) / float(FOLDS - 1);
    float x = gl_FragCoord.x / uSize.x;
    if (at.y >= FOLDS) {
        outColor = vec4(palette(n * 0.8 + x * 0.35 + uTime * 0.03), 1.0);
        return;
    }
    float row = uNewestRow - float(i * 4) / HISTORY;
    float px = 1.0 / uSize.y;
    float h = foldHeight(x, n, row);
    float slope = (foldHeight(x + 2.0 * px, n, row) - h) / (2.0 * px * uSize.x / uSize.y);
    outColor = vec4(h, inversesqrt(1.0 + slope * slope), 0.0, 1.0);
}
