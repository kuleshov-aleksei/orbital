//! A GLES 3 context without a display server. Tries every way that could work
//! on this machine and says what happened to each, because the Mali library's
//! headless support is only known by trying it.

use glow::HasContext;
use khronos_egl as egl;
use std::ffi::{CStr, CString, c_char, c_int, c_void};
use std::fs::{File, OpenOptions};
use std::os::fd::AsRawFd;
use std::ptr;

type Egl = egl::DynamicInstance<egl::EGL1_4>;
type QueryDevices = unsafe extern "system" fn(egl::Int, *mut *mut c_void, *mut egl::Int) -> egl::Boolean;
type GetPlatformDisplay =
    unsafe extern "system" fn(egl::Enum, *mut c_void, *const egl::Int) -> egl::EGLDisplay;

const PLATFORM_GBM: egl::Enum = 0x31D7;
const PLATFORM_SURFACELESS: egl::Enum = 0x31DD;
const PLATFORM_DEVICE: egl::Enum = 0x313F;
const RTLD_NOW: c_int = 2;
const GBM_BO_USE_RENDERING: u32 = 4;

unsafe extern "C" {
    fn dlopen(name: *const c_char, flags: c_int) -> *mut c_void;
    fn dlsym(lib: *mut c_void, name: *const c_char) -> *mut c_void;
    fn dlerror() -> *const c_char;
}

/// A shared library that stays loaded for the life of the process.
struct Lib(*mut c_void);

impl Lib {
    fn open(name: &str) -> Result<Lib, String> {
        let c = CString::new(name).unwrap();
        // SAFETY: valid C string; dlerror is read right after the failure.
        unsafe {
            let lib = dlopen(c.as_ptr(), RTLD_NOW);
            if !lib.is_null() {
                return Ok(Lib(lib));
            }
            let e = dlerror();
            Err(if e.is_null() { format!("{name}: unknown error") } else { CStr::from_ptr(e).to_string_lossy().into_owned() })
        }
    }

    fn sym(&self, name: &str) -> *mut c_void {
        let c = CString::new(name).unwrap();
        // SAFETY: the library is never closed.
        unsafe { dlsym(self.0, c.as_ptr()) }
    }
}

struct Gbm {
    create_device: unsafe extern "C" fn(c_int) -> *mut c_void,
    surface_create: unsafe extern "C" fn(*mut c_void, u32, u32, u32, u32) -> *mut c_void,
}

impl Gbm {
    fn load() -> Result<Gbm, String> {
        let lib = Lib::open("libgbm.so.1")?;
        let (device, surface) = (lib.sym("gbm_create_device"), lib.sym("gbm_surface_create"));
        if device.is_null() || surface.is_null() {
            return Err("libgbm.so.1 lacks gbm_create_device or gbm_surface_create".into());
        }
        // SAFETY: these are the functions' signatures in gbm.h.
        unsafe { Ok(Gbm { create_device: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(c_int) -> *mut c_void>(device), surface_create: std::mem::transmute::<*mut c_void, unsafe extern "C" fn(*mut c_void, u32, u32, u32, u32) -> *mut c_void>(surface) }) }
    }
}

pub struct Context {
    pub gl: glow::Context,
    /// Which attempt worked.
    pub how: String,
    renderer: String,
    /// The driver draws on the CPU.
    pub software: bool,
    // Kept open: the driver uses the DRM node through the GBM device.
    _node: Option<File>,
}

/// Returns the first context on a real GPU, or one that draws on the CPU when
/// there is no GPU: then it prints to stderr what each attempt answered.
pub fn create() -> Result<Context, String> {
    // SAFETY: loads the system's EGL library.
    let egl = unsafe { Egl::load_required_from_filename("libEGL.so.1") }.map_err(|e| format!("libEGL.so.1: {e:?}"))?;
    let gles = Lib::open("libGLESv2.so.2")?;
    let mut answers = vec![];
    let gbm = Gbm::load().map_err(|e| answers.push(format!("gbm: {e}"))).ok();

    // Contexts on the CPU are only counted: making one current again is
    // easier than keeping it while others are tried.
    let mut software = None;
    let attempts = attempts(&egl, gbm.is_some());
    for (i, attempt) in attempts.iter().enumerate() {
        match attempt.start(&egl, &gles, gbm.as_ref()) {
            Ok(context) if !context.software => return Ok(context),
            Ok(context) => {
                answers.push(format!("{}: {}", attempt.name(), context.renderer));
                software = software.or(Some(i));
            }
            Err(e) => answers.push(format!("{}: {e}", attempt.name())),
        }
    }
    for answer in answers {
        eprintln!("  {answer}");
    }
    match software {
        Some(i) => attempts[i].start(&egl, &gles, gbm.as_ref()),
        None => Err("no headless EGL display works here".into()),
    }
}

enum Attempt {
    Gbm(String),
    /// NVIDIA's driver without a display server.
    Device(usize, *mut c_void),
    Surfaceless,
    Default,
}

fn attempts(egl: &Egl, gbm: bool) -> Vec<Attempt> {
    let mut out: Vec<Attempt> = if gbm { drm_nodes().into_iter().map(Attempt::Gbm).collect() } else { vec![] };
    out.extend(devices(egl).into_iter().enumerate().map(|(i, d)| Attempt::Device(i, d)));
    out.extend([Attempt::Surfaceless, Attempt::Default]);
    out
}

impl Attempt {
    fn name(&self) -> String {
        match self {
            Attempt::Gbm(path) => format!("gbm on {path}"),
            Attempt::Device(i, _) => format!("EGL device {i}"),
            Attempt::Surfaceless => "surfaceless platform".into(),
            Attempt::Default => "default display".into(),
        }
    }

    fn start(&self, egl: &Egl, gles: &Lib, gbm: Option<&Gbm>) -> Result<Context, String> {
        let mut node = None;
        let gl = match self {
            Attempt::Gbm(path) => {
                let (gl, file) = try_gbm(egl, gles, gbm.ok_or("no libgbm")?, path)?;
                node = Some(file);
                gl
            }
            Attempt::Device(_, device) => start(egl, gles, platform_display(egl, PLATFORM_DEVICE, *device)?, None)?,
            Attempt::Surfaceless => start(egl, gles, platform_display(egl, PLATFORM_SURFACELESS, ptr::null_mut())?, None)?,
            Attempt::Default => {
                // SAFETY: the default display takes no native handle.
                let display = unsafe { egl.get_display(egl::DEFAULT_DISPLAY) };
                start(egl, gles, display.ok_or("no default display")?, None)?
            }
        };
        // SAFETY: the context is current.
        let renderer = unsafe { gl.get_parameter_string(glow::RENDERER) };
        let software = ["llvmpipe", "softpipe", "swrast"].iter().any(|n| renderer.to_lowercase().contains(n));
        Ok(Context { gl, how: self.name(), renderer, software, _node: node })
    }
}

/// The GPUs EGL_EXT_device_enumeration lists; none without the extension.
fn devices(egl: &Egl) -> Vec<*mut c_void> {
    let extensions = egl.query_string(None, egl::EXTENSIONS).map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    // EGL_EXT_device_base is the older name for enumeration and query together.
    if !extensions.split(' ').any(|e| e == "EGL_EXT_device_enumeration" || e == "EGL_EXT_device_base") {
        return vec![];
    }
    let Some(f) = egl.get_proc_address("eglQueryDevicesEXT") else { return vec![] };
    let mut list = [ptr::null_mut(); 8];
    let mut count = 0;
    // SAFETY: the signature given by the extension; the list holds 8 handles.
    let ok = unsafe {
        let f = std::mem::transmute::<extern "system" fn(), QueryDevices>(f);
        f(list.len() as egl::Int, list.as_mut_ptr(), &mut count)
    };
    if ok == egl::TRUE { list[..(count.max(0) as usize).min(list.len())].to_vec() } else { vec![] }
}

/// Render nodes first: they need no display master rights.
fn drm_nodes() -> Vec<String> {
    let mut names: Vec<String> = std::fs::read_dir("/dev/dri")
        .map(|dir| dir.flatten().filter_map(|e| e.file_name().into_string().ok()).collect())
        .unwrap_or_default();
    names.retain(|n| n.starts_with("renderD") || n.starts_with("card"));
    names.sort_by_key(|n| (!n.starts_with("renderD"), n.clone()));
    names.into_iter().map(|n| format!("/dev/dri/{n}")).collect()
}

fn try_gbm(egl: &Egl, gles: &Lib, gbm: &Gbm, path: &str) -> Result<(glow::Context, File), String> {
    let node = OpenOptions::new().read(true).write(true).open(path).map_err(|e| e.to_string())?;
    // SAFETY: the fd stays open as long as the context (Context._node).
    let device = unsafe { (gbm.create_device)(node.as_raw_fd()) };
    if device.is_null() {
        return Err(format!("gbm_create_device failed ({})", std::io::Error::last_os_error()));
    }
    let display = platform_display(egl, PLATFORM_GBM, device)?;
    Ok((start(egl, gles, display, Some((gbm, device)))?, node))
}

fn platform_display(egl: &Egl, platform: egl::Enum, native: *mut c_void) -> Result<egl::Display, String> {
    let f = egl
        .get_proc_address("eglGetPlatformDisplayEXT")
        .ok_or("eglGetPlatformDisplayEXT is missing")?;
    // SAFETY: the signature given by EGL_EXT_platform_base.
    let display = unsafe {
        let f = std::mem::transmute::<extern "system" fn(), GetPlatformDisplay>(f);
        f(platform, native, ptr::null())
    };
    if display.is_null() {
        return Err(format!("no display ({})", last_error(egl)));
    }
    // SAFETY: a display EGL just returned.
    Ok(unsafe { egl::Display::from_ptr(display) })
}

fn last_error(egl: &Egl) -> String {
    egl.get_error().map_or("no EGL error set".into(), |e| e.to_string())
}

/// Initialises the display and makes a GLES 3 context current on this thread.
fn start(egl: &Egl, gles: &Lib, display: egl::Display, gbm: Option<(&Gbm, *mut c_void)>) -> Result<glow::Context, String> {
    egl.initialize(display).map_err(|e| format!("eglInitialize: {e}"))?;
    let result = make_current(egl, display, gbm);
    if let Err(e) = result {
        let _ = egl.terminate(display);
        return Err(e);
    }
    // SAFETY: the context is current; addresses come from the GLES library,
    // or from EGL for extensions.
    Ok(unsafe {
        glow::Context::from_loader_function(|name| {
            let p = gles.sym(name);
            if !p.is_null() {
                return p.cast_const();
            }
            egl.get_proc_address(name).map_or(ptr::null(), |f| f as *const c_void)
        })
    })
}

fn make_current(egl: &Egl, display: egl::Display, gbm: Option<(&Gbm, *mut c_void)>) -> Result<(), String> {
    egl.bind_api(egl::OPENGL_ES_API).map_err(|e| format!("eglBindAPI: {e}"))?;
    let mut last = "no EGL config supports GLES 3".to_string();
    // Everything is drawn to our own framebuffers, so any config will do; which
    // surface types the driver offers differs by platform.
    for surface_type in [egl::PBUFFER_BIT, egl::WINDOW_BIT, 0] {
        let attribs = [egl::SURFACE_TYPE, surface_type, egl::RENDERABLE_TYPE, egl::OPENGL_ES3_BIT, egl::RED_SIZE, 8, egl::GREEN_SIZE, 8, egl::BLUE_SIZE, 8, egl::NONE];
        let config = match egl.choose_first_config(display, &attribs) {
            Ok(Some(config)) => config,
            Ok(None) => continue,
            Err(e) => {
                last = format!("eglChooseConfig: {e}");
                continue;
            }
        };
        let context = match egl.create_context(display, config, None, &[egl::CONTEXT_CLIENT_VERSION, 3, egl::NONE]) {
            Ok(context) => context,
            Err(e) => {
                last = format!("eglCreateContext: {e}");
                continue;
            }
        };
        match egl.make_current(display, None, None, Some(context)) {
            Ok(()) => return Ok(()),
            Err(e) => last = format!("eglMakeCurrent without a surface: {e}"),
        }
        let surface = match (surface_type, gbm) {
            (egl::PBUFFER_BIT, _) => egl
                .create_pbuffer_surface(display, config, &[egl::WIDTH, 16, egl::HEIGHT, 16, egl::NONE])
                .map_err(|e| format!("eglCreatePbufferSurface: {e}")),
            (egl::WINDOW_BIT, Some((gbm, device))) => gbm_surface(egl, display, config, gbm, device),
            _ => continue,
        };
        match surface {
            Ok(s) => match egl.make_current(display, Some(s), Some(s), Some(context)) {
                Ok(()) => return Ok(()),
                Err(e) => last = format!("eglMakeCurrent: {e}"),
            },
            Err(e) => last = e,
        }
    }
    Err(last)
}

fn gbm_surface(egl: &Egl, display: egl::Display, config: egl::Config, gbm: &Gbm, device: *mut c_void) -> Result<egl::Surface, String> {
    let format = egl.get_config_attrib(display, config, egl::NATIVE_VISUAL_ID).map_err(|e| format!("eglGetConfigAttrib: {e}"))?;
    // SAFETY: a live GBM device, and a surface in the config's own format.
    unsafe {
        let native = (gbm.surface_create)(device, 16, 16, format as u32, GBM_BO_USE_RENDERING);
        if native.is_null() {
            return Err("gbm_surface_create failed".into());
        }
        egl.create_window_surface(display, config, native, None).map_err(|e| format!("eglCreateWindowSurface: {e}"))
    }
}
