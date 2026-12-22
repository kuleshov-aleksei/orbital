//! The passes: the folds' shapes, the mist at quarter size, the scene, two
//! blur passes at half size, then NV12.

use super::nv12;
use super::signal::{BANDS, Features};
use glow::HasContext;
use std::time::Instant;

const HISTORY: usize = 64;
/// Rows of the folds target: a shape and a colour for each of the 8 folds.
const FOLD_ROWS: i32 = 16;
pub const PASSES: [&str; 6] = ["folds", "mist", "scene", "blur h", "blur v", "nv12"];

struct Target {
    texture: glow::Texture,
    framebuffer: glow::Framebuffer,
    size: (i32, i32),
}

pub struct Renderer {
    size: (f32, f32),
    folds: glow::Program,
    mist: glow::Program,
    scene: glow::Program,
    check: glow::Program,
    blur: glow::Program,
    nv12: glow::Program,
    spectrum: glow::Texture,
    shapes: Target,
    fog: Target,
    picture: Target,
    half: [Target; 2],
    packed: Target,
    row: usize,
}

impl Renderer {
    pub fn new(gl: &glow::Context, width: usize, height: usize) -> Result<Renderer, String> {
        if !gl.supported_extensions().contains("GL_EXT_color_buffer_float") {
            return Err("the driver cannot draw into float textures (no GL_EXT_color_buffer_float)".into());
        }
        // SAFETY: the context is current on this thread, here and below.
        unsafe {
            // GLES needs a vertex array bound even with no attributes.
            let vao = gl.create_vertex_array()?;
            gl.bind_vertex_array(Some(vao));
            gl.disable(glow::DITHER);
            gl.pixel_store_i32(glow::UNPACK_ALIGNMENT, 1);
            gl.pixel_store_i32(glow::PACK_ALIGNMENT, 1);
            let spectrum = texture(gl, glow::R8, BANDS as i32, HISTORY as i32)?;
            gl.tex_parameter_i32(glow::TEXTURE_2D, glow::TEXTURE_WRAP_T, glow::REPEAT as i32);
            gl.tex_sub_image_2d(glow::TEXTURE_2D, 0, 0, 0, BANDS as i32, HISTORY as i32, glow::RED, glow::UNSIGNED_BYTE, glow::PixelUnpackData::Slice(Some(&[0; BANDS * HISTORY])));
            let (w, h) = (width as i32, height as i32);
            let (pw, ph) = nv12::packed_size(width, height);
            Ok(Renderer {
                size: (width as f32, height as f32),
                folds: program(gl, "folds", include_str!("shaders/folds.frag"))?,
                mist: program(gl, "mist", include_str!("shaders/mist.frag"))?,
                scene: program(gl, "scene", include_str!("shaders/scene.frag"))?,
                check: program(gl, "check", include_str!("shaders/check.frag"))?,
                blur: program(gl, "blur", include_str!("shaders/blur.frag"))?,
                nv12: program(gl, "nv12", include_str!("shaders/nv12.frag"))?,
                spectrum,
                shapes: target(gl, glow::RGBA32F, w, FOLD_ROWS)?,
                fog: target(gl, glow::RGBA16F, w / 4, h / 4)?,
                picture: target(gl, glow::RGBA8, w, h)?,
                half: [target(gl, glow::RGBA8, w / 2, h / 2)?, target(gl, glow::RGBA8, w / 2, h / 2)?],
                packed: target(gl, glow::RGBA8, pw as i32, ph as i32)?,
                row: 0,
            })
        }
    }

    /// Draws one frame and leaves the NV12 target bound for reading. With
    /// `sync`, waits for the GPU after each pass and returns the times in ms.
    pub fn draw(&mut self, gl: &glow::Context, f: &Features, sync: bool) -> Option<[f64; PASSES.len()]> {
        let mut times = [0.0; PASSES.len()];
        let mut start = Instant::now();
        let mut mark = |pass: usize| {
            if sync {
                unsafe { gl.finish() };
                times[pass] = start.elapsed().as_secs_f64() * 1000.0;
                start = Instant::now();
            }
        };
        // SAFETY: see new().
        unsafe {
            self.row = (self.row + 1) % HISTORY;
            gl.active_texture(glow::TEXTURE0);
            gl.bind_texture(glow::TEXTURE_2D, Some(self.spectrum));
            gl.tex_sub_image_2d(glow::TEXTURE_2D, 0, 0, self.row as i32, BANDS as i32, 1, glow::RED, glow::UNSIGNED_BYTE, glow::PixelUnpackData::Slice(Some(&f.bands)));

            let p = self.folds;
            begin(gl, p, &self.shapes);
            gl.uniform_2_f32(at(gl, p, "uSize").as_ref(), self.size.0, self.size.1);
            gl.uniform_1_f32(at(gl, p, "uTime").as_ref(), f.time);
            gl.uniform_1_f32(at(gl, p, "uNewestRow").as_ref(), (self.row as f32 + 0.5) / HISTORY as f32);
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
            mark(0);

            let p = self.mist;
            begin(gl, p, &self.fog);
            gl.uniform_2_f32(at(gl, p, "uSize").as_ref(), self.fog.size.0 as f32, self.fog.size.1 as f32);
            gl.uniform_1_f32(at(gl, p, "uTime").as_ref(), f.time);
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
            mark(1);

            let p = self.scene;
            begin(gl, p, &self.picture);
            bind_two(gl, p, ("uFolds", &self.shapes), ("uMist", &self.fog));
            gl.uniform_2_f32(at(gl, p, "uSize").as_ref(), self.size.0, self.size.1);
            gl.uniform_1_f32(at(gl, p, "uBeat").as_ref(), f.beat);
            gl.uniform_1_f32(at(gl, p, "uLevel").as_ref(), f.level);
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
            mark(2);

            self.blur(gl, self.picture.texture, 0, (2.0 / self.size.0 * 2.0, 0.0), 0.55);
            mark(3);
            self.blur(gl, self.half[0].texture, 1, (0.0, 2.0 / self.size.1 * 2.0), 0.0);
            mark(4);
            self.pack(gl, 0.9);
            mark(5);
        }
        sync.then_some(times)
    }

    /// The self-check picture (check.frag) through the same NV12 pass.
    pub fn draw_check(&self, gl: &glow::Context) {
        // SAFETY: see new().
        unsafe {
            begin(gl, self.check, &self.picture);
            gl.uniform_2_f32(at(gl, self.check, "uSize").as_ref(), self.size.0, self.size.1);
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
            self.pack(gl, 0.0);
        }
    }

    unsafe fn blur(&self, gl: &glow::Context, source: glow::Texture, to: usize, step: (f32, f32), threshold: f32) {
        let (p, target) = (self.blur, &self.half[to]);
        unsafe {
            begin(gl, p, target);
            gl.bind_texture(glow::TEXTURE_2D, Some(source));
            gl.uniform_2_f32(at(gl, p, "uSize").as_ref(), target.size.0 as f32, target.size.1 as f32);
            gl.uniform_2_f32(at(gl, p, "uStep").as_ref(), step.0, step.1);
            gl.uniform_1_f32(at(gl, p, "uThreshold").as_ref(), threshold);
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
        }
    }

    unsafe fn pack(&self, gl: &glow::Context, glow_gain: f32) {
        let p = self.nv12;
        unsafe {
            begin(gl, p, &self.packed);
            bind_two(gl, p, ("uScene", &self.picture), ("uGlow", &self.half[1]));
            gl.uniform_2_f32(at(gl, p, "uSize").as_ref(), self.size.0, self.size.1);
            gl.uniform_1_f32(at(gl, p, "uGlowGain").as_ref(), glow_gain);
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
        }
    }
}

unsafe fn begin(gl: &glow::Context, program: glow::Program, target: &Target) {
    unsafe {
        gl.bind_framebuffer(glow::FRAMEBUFFER, Some(target.framebuffer));
        gl.viewport(0, 0, target.size.0, target.size.1);
        // Every pixel gets overwritten: a tile-based GPU need not load the old ones.
        gl.invalidate_framebuffer(glow::FRAMEBUFFER, &[glow::COLOR_ATTACHMENT0]);
        gl.use_program(Some(program));
    }
}

/// Binds two textures to the samplers of these names; leaves unit 0 active.
unsafe fn bind_two(gl: &glow::Context, program: glow::Program, first: (&str, &Target), second: (&str, &Target)) {
    unsafe {
        gl.active_texture(glow::TEXTURE1);
        gl.bind_texture(glow::TEXTURE_2D, Some(second.1.texture));
        gl.active_texture(glow::TEXTURE0);
        gl.bind_texture(glow::TEXTURE_2D, Some(first.1.texture));
        gl.uniform_1_i32(at(gl, program, first.0).as_ref(), 0);
        gl.uniform_1_i32(at(gl, program, second.0).as_ref(), 1);
    }
}

unsafe fn at(gl: &glow::Context, program: glow::Program, name: &str) -> Option<glow::UniformLocation> {
    unsafe { gl.get_uniform_location(program, name) }
}

unsafe fn texture(gl: &glow::Context, format: u32, width: i32, height: i32) -> Result<glow::Texture, String> {
    unsafe {
        let texture = gl.create_texture()?;
        gl.bind_texture(glow::TEXTURE_2D, Some(texture));
        gl.tex_storage_2d(glow::TEXTURE_2D, 1, format, width, height);
        for (name, value) in [(glow::TEXTURE_MIN_FILTER, glow::LINEAR), (glow::TEXTURE_MAG_FILTER, glow::LINEAR), (glow::TEXTURE_WRAP_S, glow::CLAMP_TO_EDGE), (glow::TEXTURE_WRAP_T, glow::CLAMP_TO_EDGE)] {
            gl.tex_parameter_i32(glow::TEXTURE_2D, name, value as i32);
        }
        Ok(texture)
    }
}

unsafe fn target(gl: &glow::Context, format: u32, width: i32, height: i32) -> Result<Target, String> {
    unsafe {
        let texture = texture(gl, format, width, height)?;
        if format == glow::RGBA32F {
            // GLES cannot filter these: with LINEAR every read would be black.
            gl.tex_parameter_i32(glow::TEXTURE_2D, glow::TEXTURE_MIN_FILTER, glow::NEAREST as i32);
            gl.tex_parameter_i32(glow::TEXTURE_2D, glow::TEXTURE_MAG_FILTER, glow::NEAREST as i32);
        }
        let framebuffer = gl.create_framebuffer()?;
        gl.bind_framebuffer(glow::FRAMEBUFFER, Some(framebuffer));
        gl.framebuffer_texture_2d(glow::FRAMEBUFFER, glow::COLOR_ATTACHMENT0, glow::TEXTURE_2D, Some(texture), 0);
        let status = gl.check_framebuffer_status(glow::FRAMEBUFFER);
        if status != glow::FRAMEBUFFER_COMPLETE {
            return Err(format!("{width}x{height} framebuffer is incomplete ({status:#x})"));
        }
        Ok(Target { texture, framebuffer, size: (width, height) })
    }
}

unsafe fn program(gl: &glow::Context, name: &str, fragment: &str) -> Result<glow::Program, String> {
    unsafe {
        let program = gl.create_program()?;
        for (kind, source) in [(glow::VERTEX_SHADER, include_str!("shaders/fullscreen.vert")), (glow::FRAGMENT_SHADER, fragment)] {
            let shader = gl.create_shader(kind)?;
            gl.shader_source(shader, source);
            gl.compile_shader(shader);
            if !gl.get_shader_compile_status(shader) {
                return Err(format!("{name} shader: {}", gl.get_shader_info_log(shader)));
            }
            gl.attach_shader(program, shader);
            gl.delete_shader(shader);
        }
        gl.link_program(program);
        if !gl.get_program_link_status(program) {
            return Err(format!("{name} program: {}", gl.get_program_info_log(program)));
        }
        Ok(program)
    }
}
