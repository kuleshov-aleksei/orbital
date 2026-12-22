//! Drawing the visualizer on the GPU and encoding it.

pub mod analysis;
mod captions;
pub mod demo;
pub mod egl;
pub mod encode;
pub mod nv12;
pub mod readback;
pub mod render;
pub mod scene;
mod show;
mod text;
pub mod viewers;
pub mod visualizer;

use glow::HasContext;
use readback::{Readback, Timing};
use render::{Renderer, Times};
use scene::Frame;

/// The GPU context and everything drawn with it. Stays on one thread.
pub struct Painter {
    context: egl::Context,
    renderer: Renderer,
    readback: Readback,
    pub width: usize,
    pub height: usize,
}

impl Painter {
    /// Finds a GPU and checks that known colours come back right.
    pub fn new(width: usize, height: usize) -> Result<Painter, String> {
        let context = egl::create()?;
        let renderer = Renderer::new(&context.gl, width, height)?;
        let readback = Readback::new(&context.gl, width, height)?;
        let painter = Painter { context, renderer, readback, width, height };
        painter.check("setup")?;
        painter.renderer.draw_check(&painter.context.gl);
        let mut frame = painter.blank();
        painter.readback.read(&painter.context.gl, &mut frame)?;
        painter.check("the colour check")?;
        nv12::check_quadrants(&nv12::to_rgb(&frame, width, height), width, height).map_err(|e| format!("colour check failed: {e}"))?;
        Ok(painter)
    }

    /// A buffer that holds one NV12 frame.
    pub fn blank(&self) -> Vec<u8> {
        vec![0; nv12::bytes(self.width, self.height)]
    }

    /// Draws one frame into `to`. With `sync`, also times each pass, ms.
    pub fn paint(&mut self, frame: &Frame, sync: bool, to: &mut [u8]) -> Result<(Timing, Option<Times>), String> {
        let passes = self.renderer.draw(&self.context.gl, frame, sync);
        Ok((self.readback.read(&self.context.gl, to)?, passes))
    }

    /// The OpenGL error since the last check, if any.
    pub fn check(&self, what: &str) -> Result<(), String> {
        // SAFETY: the context is current on this thread.
        match unsafe { self.context.gl.get_error() } {
            glow::NO_ERROR => Ok(()),
            e => Err(format!("OpenGL error {e:#x} after {what}")),
        }
    }

    pub fn software(&self) -> bool {
        self.context.software
    }

    /// The driver, for the log.
    pub fn describe(&self) -> String {
        // SAFETY: the context is current on this thread.
        let text = |name| unsafe { self.context.gl.get_parameter_string(name) };
        format!("{} ({}), {}, {}", text(glow::RENDERER), text(glow::VENDOR), text(glow::VERSION), self.context.how)
    }
}
