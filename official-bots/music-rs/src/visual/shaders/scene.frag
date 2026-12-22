#version 300 es
// The load test: eight glowing silk folds over the noise aurora (mist.frag).
// Each fold follows the spectrum as it was a few frames earlier than the one
// in front; its shape comes ready-made from folds.frag.
precision highp float;
precision highp sampler2D;

uniform vec2 uSize;
uniform float uBeat;
uniform float uLevel;
uniform sampler2D uFolds;
uniform sampler2D uMist;
out vec4 outColor;

const int FOLDS = 8;

float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    float px = 1.0 / uSize.y;
    int column = int(gl_FragCoord.x);

    vec3 color = texture(uMist, uv).rgb;
    for (int i = FOLDS - 1; i >= 0; i--) {
        float n = float(i) / float(FOLDS - 1);
        vec2 fold = texelFetch(uFolds, ivec2(column, i), 0).xy;
        vec3 dye = texelFetch(uFolds, ivec2(column, FOLDS + i), 0).rgb;
        // Distance across the line, not straight up: steep parts stay as thin.
        float d = (uv.y - fold.x) * fold.y;

        float inside = 1.0 - smoothstep(-px, px, d);
        float sheet = inside * (0.10 + 0.32 * exp(d * 9.0));
        color = color * (1.0 - 0.35 * inside) + dye * sheet * (0.65 + 0.35 * uLevel);
        float hem = 1.0 - smoothstep(0.7 * px, 2.2 * px, abs(d));
        float halo = 0.0025 / (abs(d) + 0.006);
        color += dye * (hem * 0.8 + halo * (0.35 + 0.5 * uBeat)) * (1.0 - 0.6 * n);
    }
    color = 1.0 - exp(-color * 1.25);
    // Half a step of noise hides the bands in dark gradients. It stays still,
    // so the encoder need not send it again every frame.
    outColor = vec4(color + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}
