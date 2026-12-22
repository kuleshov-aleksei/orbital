#version 300 es
// Scene + glow to NV12 (BT.709, limited range), four bytes per RGBA pixel, so
// one glReadPixels returns the frame as the encoder wants it:
//   rows 0..H       Y, top row first
//   rows H..H*3/2   U V U V ..., half size
precision highp float;
precision highp int;
uniform sampler2D uScene;
uniform sampler2D uGlow;
uniform vec2 uSize; // of the picture
uniform float uGlowGain;
uniform float uFade; // 0: black
out vec4 outColor;

// `at` is in picture pixels from the top left.
vec3 picture(vec2 at) {
    vec2 uv = vec2(at.x, uSize.y - at.y) / uSize;
    return min(texture(uScene, uv).rgb + texture(uGlow, uv).rgb * uGlowGain, 1.0) * uFade;
}

float luma(vec3 c) {
    return (16.0 + 219.0 * dot(c, vec3(0.2126, 0.7152, 0.0722))) / 255.0;
}

vec2 chroma(vec3 c) {
    return (128.0 + 224.0 * vec2(dot(c, vec3(-0.114572, -0.385428, 0.5)),
                                 dot(c, vec3(0.5, -0.454153, -0.045847)))) / 255.0;
}

void main() {
    vec2 p = floor(gl_FragCoord.xy);
    float x = p.x * 4.0;
    if (p.y < uSize.y) {
        float y = p.y + 0.5;
        outColor = vec4(luma(picture(vec2(x + 0.5, y))), luma(picture(vec2(x + 1.5, y))),
                        luma(picture(vec2(x + 2.5, y))), luma(picture(vec2(x + 3.5, y))));
    } else {
        // The corner between four pixels: linear filtering averages them.
        float y = (p.y - uSize.y) * 2.0 + 1.0;
        outColor = vec4(chroma(picture(vec2(x + 1.0, y))), chroma(picture(vec2(x + 3.0, y))));
    }
}
