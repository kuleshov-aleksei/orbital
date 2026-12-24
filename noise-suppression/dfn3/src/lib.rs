//! DeepFilterNet3 behind a plain C interface, so the audio worklet needs no
//! generated glue code. One 480-sample frame (10 ms at 48 kHz, mono) at a time.
//!
//! Order of calls: `dfn3_alloc` + copy the model in, `dfn3_create`, then per
//! frame write to `dfn3_input`, call `dfn3_process`, read `dfn3_output`.
//! A panic aborts, which reaches JavaScript as a `WebAssembly.RuntimeError`.

use df::tract::{DfParams, DfTract, RuntimeParams};
use ndarray::{ArrayView2, ArrayViewMut2};

pub struct Denoiser {
    model: DfTract,
    input: Vec<f32>,
    output: Vec<f32>,
}

impl Denoiser {
    pub fn new(model_tar_gz: &[u8], limit_db: f32) -> Option<Self> {
        // The library's default thresholds skip filter stages whenever a frame seems
        // clean. On a good microphone that switches mid-speech, and the voice crackles.
        // These are the ones upstream's own command-line tool uses.
        let params = RuntimeParams::default_with_ch(1)
            .with_atten_lim(limit_db)
            .with_thresholds(-15., 35., 35.);
        let model = DfTract::new(DfParams::from_bytes(model_tar_gz).ok()?, &params).ok()?;
        let hop = model.hop_size;
        Some(Self {
            model,
            input: vec![0.; hop],
            output: vec![0.; hop],
        })
    }

    fn process(&mut self) -> bool {
        let shape = (1, self.input.len());
        let Ok(input) = ArrayView2::from_shape(shape, &self.input) else {
            return false;
        };
        let Ok(output) = ArrayViewMut2::from_shape(shape, &mut self.output) else {
            return false;
        };
        self.model.process(input, output).is_ok()
    }
}

/// Memory for the model archive. `dfn3_create` takes it back.
#[no_mangle]
pub extern "C" fn dfn3_alloc(len: usize) -> *mut u8 {
    Box::into_raw(vec![0u8; len].into_boxed_slice()) as *mut u8
}

/// Loads the model and releases its archive. Null when the model is not usable.
///
/// # Safety
/// `model` must come from `dfn3_alloc(len)` and not be used afterwards.
#[no_mangle]
pub unsafe extern "C" fn dfn3_create(model: *mut u8, len: usize, limit_db: f32) -> *mut Denoiser {
    let model = Box::from_raw(std::ptr::slice_from_raw_parts_mut(model, len));
    match Denoiser::new(&model, limit_db) {
        Some(denoiser) => Box::into_raw(Box::new(denoiser)),
        None => std::ptr::null_mut(),
    }
}

/// # Safety
/// `d` must be a live pointer from `dfn3_create`; the same goes for every function below.
#[no_mangle]
pub unsafe extern "C" fn dfn3_frame_size(d: *const Denoiser) -> usize {
    (*d).input.len()
}

/// # Safety
/// See `dfn3_frame_size`.
#[no_mangle]
pub unsafe extern "C" fn dfn3_input(d: *mut Denoiser) -> *mut f32 {
    (*d).input.as_mut_ptr()
}

/// # Safety
/// See `dfn3_frame_size`.
#[no_mangle]
pub unsafe extern "C" fn dfn3_output(d: *const Denoiser) -> *const f32 {
    (*d).output.as_ptr()
}

/// Denoises the input frame into the output frame. 1 on success, 0 on failure.
///
/// # Safety
/// See `dfn3_frame_size`.
#[no_mangle]
pub unsafe extern "C" fn dfn3_process(d: *mut Denoiser) -> i32 {
    (*d).process() as i32
}

/// The most the noise may be reduced, in dB (100 or more: no limit).
///
/// # Safety
/// See `dfn3_frame_size`.
#[no_mangle]
pub unsafe extern "C" fn dfn3_set_limit(d: *mut Denoiser, limit_db: f32) {
    (*d).model.set_atten_lim(limit_db);
}

/// # Safety
/// See `dfn3_frame_size`. `d` must not be used afterwards.
#[no_mangle]
pub unsafe extern "C" fn dfn3_free(d: *mut Denoiser) {
    drop(Box::from_raw(d));
}

/// The inference engine links a random number generator it doesn't use while
/// denoising. A fixed sequence keeps the module free of JavaScript imports.
/// Nothing here may be used for security.
#[cfg(target_family = "wasm")]
#[no_mangle]
unsafe extern "Rust" fn __getrandom_v03_custom(
    dest: *mut u8,
    len: usize,
) -> Result<(), getrandom::Error> {
    for i in 0..len {
        dest.add(i).write((i as u8).wrapping_mul(167).wrapping_add(13));
    }
    Ok(())
}
