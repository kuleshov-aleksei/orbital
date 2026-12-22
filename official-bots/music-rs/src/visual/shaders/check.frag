#version 300 es
// Known colours for the self check: red, green / blue, white (top row first).
precision highp float;
uniform vec2 uSize;
out vec4 outColor;
void main() {
    bool right = gl_FragCoord.x > uSize.x * 0.5;
    bool top = gl_FragCoord.y > uSize.y * 0.5;
    vec3 c = top ? (right ? vec3(0, 1, 0) : vec3(1, 0, 0))
                 : (right ? vec3(1, 1, 1) : vec3(0, 0, 1));
    outColor = vec4(c, 1.0);
}
