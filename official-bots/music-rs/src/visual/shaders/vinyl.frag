#version 300 es
// A record under a lamp. The last seconds of sound run through its grooves,
// from the needle to the label; the needle moves inwards as the song plays.
precision highp float;

uniform vec2 uSize;
uniform float uTime;
uniform float uBeat;
uniform float uLevel;
uniform float uBass;
uniform float uProgress;
uniform float uSpin; // radians
uniform float uNewestRow;
uniform vec3 uA; // ink
uniform vec3 uB; // paper
uniform sampler2D uSpectrum;
out vec4 outColor;

const float PI = 3.14159265;
const float EDGE = 0.60;
const float INNER = 0.235;
const float LABEL = 0.205;

float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

// Distance to a line from a to b.
float segment(vec2 p, vec2 a, vec2 b) {
    vec2 d = b - a;
    return length(p - a - d * clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0));
}

void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    float px = 1.0 / uSize.y;
    vec2 p = vec2((uv.x - 0.855) * uSize.x / uSize.y, uv.y - 0.5);
    float r = length(p);
    vec2 dir = p / max(r, 1e-4);

    // The table, with the lamp's light on it.
    float lamp = exp(-dot(p - vec2(-0.2, 0.25), p - vec2(-0.2, 0.25)) * 1.6);
    vec3 table = vec3(0.045, 0.040, 0.050) + uA * lamp * (0.05 + 0.05 * uLevel);
    // The record's shadow.
    table *= 1.0 - 0.6 * smoothstep(0.09, 0.0, length(p - vec2(-0.012, -0.018)) - EDGE);

    vec3 record = vec3(0.022, 0.021, 0.026);
    if (r < EDGE) {
        float t = (r - INNER) / (EDGE - INNER); // 0 at the label, 1 at the edge
        if (t > 0.0) {
            // Light on grooves makes a bow tie that stays put as they turn.
            float sway = 0.03 * sin(uSpin);
            float a = dot(dir, vec2(cos(2.3 + sway), sin(2.3 + sway)));
            float b = dot(dir, vec2(cos(0.6 - sway), sin(0.6 - sway)));
            float shine = pow(abs(a), 22.0) * 0.9 + pow(abs(b), 60.0) * 0.45;
            float groove = 0.5 + 0.5 * sin(r * uSize.y * 1.9);
            // Wider gaps between the songs of the side.
            float gap = smoothstep(0.012, 0.0, abs(fract(t * 4.0 + 0.5) - 0.5) / 4.0);
            record += vec3(0.30, 0.29, 0.33) * shine * (0.55 + 0.45 * groove) * (0.55 + 0.45 * uLevel);
            record *= 1.0 - 0.55 * gap;
            // The sound: low notes at the bottom, high ones at the top, both sides.
            float band = (atan(p.y, abs(p.x)) / PI + 0.5) * 60.0 + 2.0;
            float v = texture(uSpectrum, vec2(band / 64.0, uNewestRow - (1.0 - t) * 44.0 / 64.0)).r;
            record += uA * v * v * (0.25 + 0.95 * t * t) * (0.45 + 0.55 * groove) * smoothstep(0.0, 0.04, t);
        }
        // The label turns with the record.
        float s = sin(uSpin);
        float c = cos(uSpin);
        vec2 q = vec2(c * p.x + s * p.y, c * p.y - s * p.x);
        float half_paper = smoothstep(-px, px, q.y);
        vec3 label = mix(uA, uB, half_paper) * (0.80 + 0.12 * uBass + 0.08 * uBeat);
        float band_ring = smoothstep(px, -px, abs(r - 0.112) - 0.012);
        label = mix(label, vec3(0.05), band_ring);
        label = mix(label, mix(uB, uA, half_paper) * 0.86, smoothstep(px, -px, r - 0.1));
        // A line of print on the paper half.
        label = mix(label, vec3(0.10), smoothstep(px, -px, max(abs(q.y - 0.158) - 0.006, abs(q.x) - 0.06)));
        label = mix(label, vec3(0.02), smoothstep(px, -px, r - 0.014));
        record = mix(record, label, smoothstep(px, -px, r - LABEL));
        // The rim catches light.
        record += 0.10 * smoothstep(2.5 * px, 0.0, abs(r - EDGE + 0.004));
    }
    vec3 color = mix(table, record, smoothstep(px, -px, r - EDGE));

    // The arm: its needle goes from the edge to the label.
    vec2 pivot = vec2(-0.30, 0.56);
    float at = 2.86 + 0.12 * uProgress;
    vec2 needle = vec2(cos(at), sin(at)) * mix(EDGE - 0.02, INNER + 0.015, uProgress);
    needle += vec2(0.0, 0.0008) * sin(uTime * 40.0) * uLevel;
    vec2 back = normalize(needle - pivot);
    float shadow = min(segment(p + vec2(0.012, 0.022), pivot, needle) - 0.007, length(p + vec2(0.012, 0.022) - pivot) - 0.05);
    color *= 1.0 - 0.55 * smoothstep(0.016, 0.0, shadow);
    float arm = segment(p, pivot, needle);
    float round_tube = clamp(arm / 0.0065, 0.0, 1.0);
    color = mix(color, vec3(0.72, 0.70, 0.72) * (1.0 - 0.65 * round_tube * round_tube), smoothstep(px, -px, arm - 0.0065));
    float head = segment(p, needle - back * 0.045, needle) - 0.014;
    color = mix(color, uA * 0.9, smoothstep(px, -px, head));
    float base = length(p - pivot);
    color = mix(color, mix(vec3(0.16), vec3(0.34), smoothstep(0.05, 0.0, base)), smoothstep(px, -px, base - 0.045));

    // The spectrum along the bottom of the text column; it fills with paper
    // colour as the song plays.
    vec2 bars = vec2((uv.x - 0.05) / 0.47, (uv.y - 0.09) / 0.10);
    if (bars.x > 0.0 && bars.x < 1.0 && bars.y > 0.0 && bars.y < 1.05) {
        float i = floor(bars.x * 64.0);
        float v = texelFetch(uSpectrum, ivec2(int(i), int(uNewestRow * 64.0)), 0).r;
        float on = step(fract(bars.x * 64.0), 0.66) * step(bars.y, 0.05 + 0.95 * v);
        color = mix(color, (i + 0.5) / 64.0 < uProgress ? uB : uA, on * 0.95);
    }
    outColor = vec4(color + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}
