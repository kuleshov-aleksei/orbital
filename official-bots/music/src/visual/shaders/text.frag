#version 300 es
// A glyph from the atlas. A soft edge moves across the word as it is sung.
precision highp float;
uniform sampler2D uAtlas;
in vec2 vAtlas;
in float vAcross;
flat in float vProgress;
flat in vec4 vSung;
flat in vec4 vUnsung;
out vec4 outColor;

const float SOFT = 0.25;

void main() {
    float edge = vProgress * (1.0 + SOFT) - SOFT;
    vec4 ink = mix(vSung, vUnsung, smoothstep(edge, edge + SOFT, vAcross));
    outColor = vec4(ink.rgb, ink.a * texture(uAtlas, vAtlas).r);
}
