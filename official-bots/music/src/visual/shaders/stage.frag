#version 300 es
// The stage in front of the beams (beams.frag): a wall of lamps that shows the
// spectrum, dust in the light, a ring on the beat, and the song's progress.
precision highp float;

uniform vec2 uSize;
uniform float uTime;
uniform float uBeat;
uniform float uLevel;
uniform float uProgress;
uniform float uText; // how much text stands in the middle, 0..1
uniform float uNewestRow;
uniform vec3 uA;
uniform vec3 uB;
uniform sampler2D uSpectrum;
uniform sampler2D uBack;
out vec4 outColor;

float hash(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
}

// One layer of dust: at most one speck per cell.
float dust(vec2 p, float cell, float size) {
    vec2 id = floor(p / cell);
    vec2 in_cell = p - (id + 0.5) * cell;
    vec2 offset = (vec2(hash(id), hash(id + 71.0)) - 0.5) * cell * 0.7;
    float twinkle = 0.5 + 0.5 * sin(uTime * (0.6 + hash(id + 5.0)) + hash(id + 9.0) * 6.28);
    float d = length(in_cell - offset);
    return step(0.55, hash(id + 31.0)) * twinkle * smoothstep(size, size * 0.3, d);
}

void main() {
    vec2 uv = gl_FragCoord.xy / uSize;
    float unit = uSize.y / 1080.0;
    vec3 back = texture(uBack, uv).rgb;
    vec3 color = back;

    // Dust shows where light falls on it.
    vec2 p = gl_FragCoord.xy / unit;
    float specks = dust(p + vec2(uTime * 9.0, -uTime * 14.0), 96.0, 2.6)
        + 0.6 * dust(p + vec2(-uTime * 5.0, -uTime * 8.0), 61.0, 1.8);
    color += specks * (back * 5.0 + 0.05);

    // A ring runs outwards from the middle after a beat.
    vec2 c = vec2((uv.x - 0.5) * uSize.x / uSize.y, uv.y - 0.56);
    float ring = length(c) - (1.0 - uBeat) * 1.1 - 0.12;
    color += uB * exp(-ring * ring * 900.0) * uBeat * uBeat * 0.22 * uLevel;

    // The wall: 64 columns to each side, lamps from the floor up.
    if (uv.y < 0.21) {
        const float COLUMNS = 128.0;
        float column = floor(uv.x * COLUMNS);
        float band = abs(column + 0.5 - COLUMNS * 0.5) - 0.5;
        float v = texelFetch(uSpectrum, ivec2(int(band), int(uNewestRow * 64.0)), 0).r;
        float lamp = uSize.x / COLUMNS;
        float row = floor(gl_FragCoord.y / lamp);
        float rows = 0.2 * uSize.y / lamp;
        vec2 q = abs(fract(gl_FragCoord.xy / lamp) - 0.5);
        float round_lamp = smoothstep(0.42, 0.30, length(max(q - 0.12, 0.0)) + 0.12);
        float lit = clamp(v * rows - row, 0.0, 1.0);
        vec3 tint = mix(uA, uB, row / rows);
        color += tint * round_lamp * (0.035 + 0.85 * lit);
    }

    // Quieter behind the words, and towards the edges.
    float middle = (uv.y - 0.55) / 0.2;
    color *= 1.0 - 0.45 * uText * exp(-middle * middle);
    vec2 edge = uv - 0.5;
    color *= 1.0 - 0.9 * dot(edge, edge);
    color = 1.0 - exp(-color * 1.35);

    if (uProgress > 0.0 && gl_FragCoord.y > uSize.y - 4.0 * unit) {
        color = mix(color, uv.x < uProgress ? mix(uA, uB, uv.x) : vec3(0.35), uv.x < uProgress ? 0.9 : 0.25);
    }
    outColor = vec4(color + (hash(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}
