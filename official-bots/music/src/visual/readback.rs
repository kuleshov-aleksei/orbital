//! Reads the packed NV12 target back: the GPU copies it into a pixel buffer,
//! a fence says when that is done, then the CPU copies it out.

use super::nv12;
use glow::HasContext;
use std::time::{Duration, Instant};

pub struct Timing {
    /// Waiting for the GPU to finish the frame.
    pub wait: Duration,
    /// Mapping the buffer and copying it to normal memory.
    pub copy: Duration,
}

pub struct Readback {
    buffer: glow::Buffer,
    size: (i32, i32),
    bytes: usize,
}

impl Readback {
    pub fn new(gl: &glow::Context, width: usize, height: usize) -> Result<Readback, String> {
        let bytes = nv12::bytes(width, height);
        let (w, h) = nv12::packed_size(width, height);
        // SAFETY: the context is current on this thread.
        let buffer = unsafe {
            let buffer = gl.create_buffer()?;
            gl.bind_buffer(glow::PIXEL_PACK_BUFFER, Some(buffer));
            gl.buffer_data_size(glow::PIXEL_PACK_BUFFER, bytes as i32, glow::STREAM_READ);
            gl.bind_buffer(glow::PIXEL_PACK_BUFFER, None);
            buffer
        };
        Ok(Readback { buffer, size: (w as i32, h as i32), bytes })
    }

    /// Copies the bound framebuffer to `to`, once the GPU has drawn it.
    pub fn read(&self, gl: &glow::Context, to: &mut [u8]) -> Result<Timing, String> {
        let start = Instant::now();
        // SAFETY: the buffer is as large as the target; the mapping covers
        // `bytes` and is only read before unmapping.
        unsafe {
            gl.bind_buffer(glow::PIXEL_PACK_BUFFER, Some(self.buffer));
            gl.read_pixels(0, 0, self.size.0, self.size.1, glow::RGBA, glow::UNSIGNED_BYTE, glow::PixelPackData::BufferOffset(0));
            let fence = gl.fence_sync(glow::SYNC_GPU_COMMANDS_COMPLETE, 0)?;
            let status = gl.client_wait_sync(fence, glow::SYNC_FLUSH_COMMANDS_BIT, 2_000_000_000);
            gl.delete_sync(fence);
            if status != glow::ALREADY_SIGNALED && status != glow::CONDITION_SATISFIED {
                return Err(format!("the GPU did not finish a frame within 2 s (status {status:#x})"));
            }
            let drawn = Instant::now();
            let mapped = gl.map_buffer_range(glow::PIXEL_PACK_BUFFER, 0, self.bytes as i32, glow::MAP_READ_BIT);
            if mapped.is_null() {
                return Err(format!("glMapBufferRange failed ({:#x})", gl.get_error()));
            }
            to.copy_from_slice(std::slice::from_raw_parts(mapped, self.bytes));
            gl.unmap_buffer(glow::PIXEL_PACK_BUFFER);
            gl.bind_buffer(glow::PIXEL_PACK_BUFFER, None);
            Ok(Timing { wait: drawn - start, copy: drawn.elapsed() })
        }
    }
}
