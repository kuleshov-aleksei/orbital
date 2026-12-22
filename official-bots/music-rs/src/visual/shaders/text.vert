#version 300 es
// One quad per glyph (text.rs, Quad). Positions are pixels from the top left.
layout(location = 0) in vec4 aPlace;
layout(location = 1) in vec4 aAtlas;
layout(location = 2) in vec3 aWipe;
layout(location = 3) in vec4 aSung;
layout(location = 4) in vec4 aUnsung;
uniform vec2 uSize;
out vec2 vAtlas;
out float vAcross;
flat out float vProgress;
flat out vec4 vSung;
flat out vec4 vUnsung;

void main() {
    vec2 corner = vec2(float(gl_VertexID & 1), float(gl_VertexID >> 1));
    vec2 at = mix(aPlace.xy, aPlace.zw, corner) / uSize;
    gl_Position = vec4(at.x * 2.0 - 1.0, 1.0 - at.y * 2.0, 0.0, 1.0);
    vAtlas = mix(aAtlas.xy, aAtlas.zw, corner);
    vAcross = mix(aWipe.x, aWipe.y, corner.x);
    vProgress = aWipe.z;
    vSung = aSung;
    vUnsung = aUnsung;
}
