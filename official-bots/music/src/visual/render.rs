//! The passes of each scene: its soft or heavy parts at a smaller size, the picture,
//! the text on it, a glow from its bright parts (two blur passes at half size),
//! then NV12.

use super::analysis::BANDS;
use super::captions;
use super::nv12;
use super::scene::{Frame, Style, colours};
use super::text::{ATLAS, Quad, Text, Upload};
use glow::HasContext;
use std::time::Instant;

/// Spectra to look back on: 2 s at 30 fps.
const HISTORY: usize = 64;
/// Rows of the folds target: a shape and a colour for each of the 8 folds.
const FOLD_ROWS: i32 = 16;
/// A new scene comes out of black in this many seconds.
const FADE_IN: f32 = 0.45;
/// The record's 33 1/3 turns a minute, in radians per second.
const SPIN: f32 = 100.0 / 3.0 / 60.0 * std::f32::consts::TAU;

struct Target {
    texture: glow::Texture,
    framebuffer: glow::Framebuffer,
    size: (i32, i32),
}

pub struct Renderer {
    size: (f32, f32),
    folds: glow::Program,
    mist: glow::Program,
    silk: glow::Program,
    beams: glow::Program,
    stage: glow::Program,
    vinyl: glow::Program,
    tunnel: glow::Program,
    letters: glow::Program,
    check: glow::Program,
    blur: glow::Program,
    nv12: glow::Program,
    spectrum: glow::Texture,
    atlas: glow::Texture,
    /// For passes without vertices, and for the text's quads.
    no_vertices: glow::VertexArray,
    quads: glow::VertexArray,
    quad_buffer: glow::Buffer,
    shapes: Target,
    fog: Target,
    picture: Target,
    half: [Target; 2],
    packed: Target,
    row: usize,
    text: Text,
    /// How much text the scene has to step back for, 0..1.
    behind_text: f32,
}

/// The time each pass took, ms.
pub type Times = Vec<(&'static str, f64)>;

struct Marks {
    /// None: don't wait for the GPU.
    times: Option<Times>,
    last: Instant,
}

impl Marks {
    fn done(&mut self, gl: &glow::Context, pass: &'static str) {
        if let Some(times) = &mut self.times {
            // SAFETY: the context is current on this thread.
            unsafe { gl.finish() };
            times.push((pass, self.last.elapsed().as_secs_f64() * 1000.0));
            self.last = Instant::now();
        }
    }
}

impl Renderer {
    pub fn new(gl: &glow::Context, width: usize, height: usize) -> Result<Renderer, String> {
        if !gl.supported_extensions().contains("GL_EXT_color_buffer_float") {
            return Err("the driver cannot draw into float textures (no GL_EXT_color_buffer_float)".into());
        }
        // SAFETY: the context is current on this thread, here and below.
        unsafe {
            // GLES needs a vertex array bound even with no attributes.
            let no_vertices = gl.create_vertex_array()?;
            let quads = gl.create_vertex_array()?;
            let quad_buffer = gl.create_buffer()?;
            gl.bind_vertex_array(Some(quads));
            gl.bind_buffer(glow::ARRAY_BUFFER, Some(quad_buffer));
            let mut offset = 0;
            // The fields of Quad, in order.
            for (at, floats) in [4, 4, 3, 4, 4].into_iter().enumerate() {
                gl.enable_vertex_attrib_array(at as u32);
                gl.vertex_attrib_pointer_f32(at as u32, floats, glow::FLOAT, false, size_of::<Quad>() as i32, offset * 4);
                gl.vertex_attrib_divisor(at as u32, 1);
                offset += floats;
            }
            gl.bind_vertex_array(Some(no_vertices));
            gl.disable(glow::DITHER);
            gl.blend_func(glow::SRC_ALPHA, glow::ONE_MINUS_SRC_ALPHA);
            gl.pixel_store_i32(glow::UNPACK_ALIGNMENT, 1);
            gl.pixel_store_i32(glow::PACK_ALIGNMENT, 1);
            let spectrum = texture(gl, glow::R8, BANDS as i32, HISTORY as i32)?;
            gl.tex_parameter_i32(glow::TEXTURE_2D, glow::TEXTURE_WRAP_T, glow::REPEAT as i32);
            upload(gl, 0, 0, BANDS, HISTORY, &[0; BANDS * HISTORY]);
            let atlas = texture(gl, glow::R8, ATLAS as i32, ATLAS as i32)?;
            let (w, h) = (width as i32, height as i32);
            let (pw, ph) = nv12::packed_size(width, height);
            Ok(Renderer {
                size: (width as f32, height as f32),
                folds: program(gl, "folds", include_str!("shaders/folds.frag"))?,
                mist: program(gl, "mist", include_str!("shaders/mist.frag"))?,
                silk: program(gl, "silk", include_str!("shaders/silk.frag"))?,
                beams: program(gl, "beams", include_str!("shaders/beams.frag"))?,
                stage: program(gl, "stage", include_str!("shaders/stage.frag"))?,
                vinyl: program(gl, "vinyl", include_str!("shaders/vinyl.frag"))?,
                tunnel: program(gl, "tunnel", include_str!("shaders/tunnel.frag"))?,
                letters: link(gl, "text", include_str!("shaders/text.vert"), include_str!("shaders/text.frag"))?,
                check: program(gl, "check", include_str!("shaders/check.frag"))?,
                blur: program(gl, "blur", include_str!("shaders/blur.frag"))?,
                nv12: program(gl, "nv12", include_str!("shaders/nv12.frag"))?,
                spectrum,
                atlas,
                no_vertices,
                quads,
                quad_buffer,
                shapes: target(gl, glow::RGBA32F, w, FOLD_ROWS)?,
                fog: target(gl, glow::RGBA16F, w / 4, h / 4)?,
                picture: target(gl, glow::RGBA8, w, h)?,
                half: [target(gl, glow::RGBA8, w / 2, h / 2)?, target(gl, glow::RGBA8, w / 2, h / 2)?],
                packed: target(gl, glow::RGBA8, pw as i32, ph as i32)?,
                row: 0,
                text: Text::new()?,
                behind_text: 0.0,
            })
        }
    }

    /// Draws one frame and leaves the NV12 target bound for reading. With
    /// `sync`, waits for the GPU after each pass and returns the times.
    pub fn draw(&mut self, gl: &glow::Context, f: &Frame, sync: bool) -> Option<Times> {
        let mut marks = Marks { times: sync.then(Vec::new), last: Instant::now() };
        let (w, h) = self.size;
        let behind_text = std::cell::Cell::new(0.0);
        self.text.frame(|text| behind_text.set(captions::compose(text, f, w, h)));
        self.behind_text = behind_text.get();
        marks.done(gl, "text layout");
        // SAFETY: see new().
        unsafe {
            self.row = (self.row + 1) % HISTORY;
            gl.active_texture(glow::TEXTURE0);
            gl.bind_texture(glow::TEXTURE_2D, Some(self.spectrum));
            let bands = f.features.bands.map(|b| (b * 255.0) as u8);
            upload(gl, 0, self.row, BANDS, 1, &bands);

            match f.style {
                Style::Silk => {
                    self.pass(gl, self.folds, &self.shapes, &[self.spectrum], f);
                    marks.done(gl, "folds");
                    self.pass(gl, self.mist, &self.fog, &[], f);
                    marks.done(gl, "mist");
                    self.pass(gl, self.silk, &self.picture, &[self.shapes.texture, self.fog.texture], f);
                    marks.done(gl, "silk");
                }
                Style::Stage => {
                    self.pass(gl, self.beams, &self.fog, &[self.spectrum], f);
                    marks.done(gl, "beams");
                    self.pass(gl, self.stage, &self.picture, &[self.spectrum, self.fog.texture], f);
                    marks.done(gl, "stage");
                }
                Style::Vinyl => {
                    self.pass(gl, self.vinyl, &self.picture, &[self.spectrum], f);
                    marks.done(gl, "vinyl");
                }
                Style::Tunnel => {
                    self.pass(gl, self.tunnel, &self.picture, &[], f);
                    marks.done(gl, "tunnel");
                }
            }
            // Onto the picture, which is still bound.
            self.draw_text(gl);
            marks.done(gl, "text");

            self.blur(gl, self.picture.texture, 0, (2.0 / w * 2.0, 0.0), 0.55);
            marks.done(gl, "blur h");
            self.blur(gl, self.half[0].texture, 1, (0.0, 2.0 / h * 2.0), 0.0);
            marks.done(gl, "blur v");
            // The poster's ink shouldn't shine like the lamps do.
            let shine = if f.style == Style::Vinyl { 0.3 } else { 0.9 };
            self.pack(gl, shine, (f.time / FADE_IN).clamp(0.0, 1.0));
            marks.done(gl, "nv12");
        }
        marks.times
    }

    /// One full-size pass with the uniforms every scene shader may use, and
    /// `textures` for its samplers, in order.
    unsafe fn pass(&self, gl: &glow::Context, p: glow::Program, to: &Target, textures: &[glow::Texture], f: &Frame) {
        let (a, b) = colours(f.style, f.seed);
        // The folds are worked out per column, but for the whole picture.
        let size = if to.texture == self.shapes.texture { self.size } else { (to.size.0 as f32, to.size.1 as f32) };
        unsafe {
            begin(gl, p, to);
            for (unit, texture) in textures.iter().enumerate().rev() {
                gl.active_texture(glow::TEXTURE0 + unit as u32);
                gl.bind_texture(glow::TEXTURE_2D, Some(*texture));
            }
            // Each shader has at most one for each unit.
            for (name, unit) in [("uSpectrum", 0), ("uFolds", 0), ("uMist", 1), ("uBack", 1)] {
                gl.uniform_1_i32(at(gl, p, name).as_ref(), unit);
            }
            gl.uniform_2_f32(at(gl, p, "uSize").as_ref(), size.0, size.1);
            gl.uniform_3_f32_slice(at(gl, p, "uA").as_ref(), &a);
            gl.uniform_3_f32_slice(at(gl, p, "uB").as_ref(), &b);
            for (name, value) in [
                ("uTime", f.time),
                ("uSeed", f.seed),
                ("uBeat", f.features.beat),
                ("uLevel", f.features.level),
                ("uBass", f.features.bass),
                ("uProgress", f.song.map_or(0.0, |s| s.progress())),
                ("uText", self.behind_text),
                ("uSpin", (f.time * SPIN) % std::f32::consts::TAU),
                ("uNewestRow", (self.row as f32 + 0.5) / HISTORY as f32),
            ] {
                gl.uniform_1_f32(at(gl, p, name).as_ref(), value);
            }
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
        }
    }

    unsafe fn draw_text(&mut self, gl: &glow::Context) {
        let quads = &self.text.quads;
        unsafe {
            gl.active_texture(glow::TEXTURE0);
            gl.bind_texture(glow::TEXTURE_2D, Some(self.atlas));
            for Upload { x, y, w, h, pixels } in self.text.uploads.drain(..) {
                upload(gl, x, y, w, h, &pixels);
            }
            if quads.is_empty() {
                return;
            }
            // SAFETY: Quad is repr(C) and only f32s, so it has no padding.
            let bytes = std::slice::from_raw_parts(quads.as_ptr().cast::<u8>(), size_of_val(&quads[..]));
            gl.bind_buffer(glow::ARRAY_BUFFER, Some(self.quad_buffer));
            gl.buffer_data_u8_slice(glow::ARRAY_BUFFER, bytes, glow::STREAM_DRAW);
            gl.use_program(Some(self.letters));
            gl.uniform_2_f32(at(gl, self.letters, "uSize").as_ref(), self.size.0, self.size.1);
            gl.uniform_1_i32(at(gl, self.letters, "uAtlas").as_ref(), 0);
            gl.bind_vertex_array(Some(self.quads));
            gl.enable(glow::BLEND);
            gl.draw_arrays_instanced(glow::TRIANGLE_STRIP, 0, 4, quads.len() as i32);
            gl.disable(glow::BLEND);
            gl.bind_vertex_array(Some(self.no_vertices));
        }
    }

    /// The self-check picture (check.frag) through the same NV12 pass.
    pub fn draw_check(&self, gl: &glow::Context) {
        // SAFETY: see new().
        unsafe {
            begin(gl, self.check, &self.picture);
            gl.uniform_2_f32(at(gl, self.check, "uSize").as_ref(), self.size.0, self.size.1);
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
            self.pack(gl, 0.0, 1.0);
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

    unsafe fn pack(&self, gl: &glow::Context, glow_gain: f32, fade: f32) {
        let p = self.nv12;
        unsafe {
            begin(gl, p, &self.packed);
            gl.active_texture(glow::TEXTURE1);
            gl.bind_texture(glow::TEXTURE_2D, Some(self.half[1].texture));
            gl.active_texture(glow::TEXTURE0);
            gl.bind_texture(glow::TEXTURE_2D, Some(self.picture.texture));
            gl.uniform_1_i32(at(gl, p, "uScene").as_ref(), 0);
            gl.uniform_1_i32(at(gl, p, "uGlow").as_ref(), 1);
            gl.uniform_2_f32(at(gl, p, "uSize").as_ref(), self.size.0, self.size.1);
            gl.uniform_1_f32(at(gl, p, "uGlowGain").as_ref(), glow_gain);
            gl.uniform_1_f32(at(gl, p, "uFade").as_ref(), fade);
            gl.draw_arrays(glow::TRIANGLES, 0, 3);
        }
    }
}

/// Copies one-byte pixels into the bound texture.
unsafe fn upload(gl: &glow::Context, x: usize, y: usize, w: usize, h: usize, pixels: &[u8]) {
    let data = glow::PixelUnpackData::Slice(Some(pixels));
    unsafe { gl.tex_sub_image_2d(glow::TEXTURE_2D, 0, x as i32, y as i32, w as i32, h as i32, glow::RED, glow::UNSIGNED_BYTE, data) };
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

/// A pass over the whole target.
unsafe fn program(gl: &glow::Context, name: &str, fragment: &str) -> Result<glow::Program, String> {
    unsafe { link(gl, name, include_str!("shaders/fullscreen.vert"), fragment) }
}

unsafe fn link(gl: &glow::Context, name: &str, vertex: &str, fragment: &str) -> Result<glow::Program, String> {
    unsafe {
        let program = gl.create_program()?;
        for (kind, source) in [(glow::VERTEX_SHADER, vertex), (glow::FRAGMENT_SHADER, fragment)] {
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
