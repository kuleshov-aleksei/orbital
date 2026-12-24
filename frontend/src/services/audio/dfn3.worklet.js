/* global AudioWorkletProcessor, registerProcessor, WebAssembly */
/**
 * Runs DeepFilterNet3 (noise-suppression/dfn3, compiled to WASM) on the audio
 * thread. Loaded by DeepFilterNetProcessor.ts as a separate file, so it can't
 * import anything.
 *
 * The browser hands over 128 samples at a time; the model takes 480. The output
 * queue starts with just enough silence that it never runs dry in between.
 *
 * Messages out: "ready", { type: "error", message }, { type: "overload", load }.
 * Messages in: "destroy".
 */
const BLOCK = 128
/** Longest wait for a full frame: 128 and 480 share a factor of 32. */
const PRIMING = 480 - 32
/** Frames per load measurement: 2 s of audio. */
const WINDOW_FRAMES = 200
const FRAME_MS = 10
/** Share of real time the model may take. Two windows in a row above it report an overload. */
const MAX_LOAD = 0.7

class Dfn3Processor extends AudioWorkletProcessor {
  constructor(options) {
    super()
    this.wasm = null
    this.denoiser = 0
    this.destroyed = false
    this.input = null
    this.inputLength = 0
    this.output = new Float32Array(480 * 2)
    this.outputStart = 0
    this.outputLength = PRIMING
    this.windowFrames = 0
    this.windowMs = 0
    this.slowWindows = 0

    this.port.onmessage = (event) => {
      if (event.data === "destroy") this.destroy()
    }
    try {
      this.load(options.processorOptions)
      this.port.postMessage({ type: "ready" })
    } catch (error) {
      this.fail(error)
    }
  }

  load({ module, model, limitDb }) {
    const wasm = new WebAssembly.Instance(module, {}).exports
    const bytes = new Uint8Array(model)
    const pointer = wasm.dfn3_alloc(bytes.length)
    new Uint8Array(wasm.memory.buffer).set(bytes, pointer)
    const denoiser = wasm.dfn3_create(pointer, bytes.length, limitDb)
    if (!denoiser) throw new Error("The model could not be loaded")
    const frameSize = wasm.dfn3_frame_size(denoiser)
    if (frameSize !== 480) throw new Error(`Unexpected frame size ${frameSize}`)
    this.input = new Float32Array(frameSize)
    this.denoiser = denoiser
    this.wasm = wasm
  }

  /** From here on the microphone passes through unprocessed: noise beats silence. */
  fail(error) {
    this.wasm = null
    this.port.postMessage({ type: "error", message: String(error?.message ?? error) })
  }

  destroy() {
    this.destroyed = true
    this.wasm = null
  }

  process(inputs, outputs) {
    if (this.destroyed) return false
    const input = inputs[0]?.[0]
    const output = outputs[0]?.[0]
    if (!input || !output) return true
    if (!this.wasm) {
      output.set(input)
      return true
    }

    try {
      this.push(input)
    } catch (error) {
      // A WASM trap leaves the module unusable.
      this.fail(error)
      output.set(input)
      return true
    }
    this.pull(output)
    return true
  }

  push(input) {
    const frameSize = this.input.length
    let taken = 0
    while (taken < BLOCK) {
      const count = Math.min(BLOCK - taken, frameSize - this.inputLength)
      this.input.set(input.subarray(taken, taken + count), this.inputLength)
      this.inputLength += count
      taken += count
      if (this.inputLength === frameSize) {
        this.denoise()
        this.inputLength = 0
      }
    }
  }

  denoise() {
    const { wasm, denoiser } = this
    const started = Date.now()
    // The views are made anew each time: they detach when the WASM memory grows.
    new Float32Array(wasm.memory.buffer, wasm.dfn3_input(denoiser), 480).set(this.input)
    if (wasm.dfn3_process(denoiser) !== 1) throw new Error("The model failed on a frame")
    const frame = new Float32Array(wasm.memory.buffer, wasm.dfn3_output(denoiser), 480)
    for (let i = 0; i < 480; i++) {
      this.output[(this.outputStart + this.outputLength + i) % this.output.length] = frame[i]
    }
    this.outputLength += 480
    this.measure(Date.now() - started)
  }

  /** Date.now() only has whole milliseconds, which evens out over a window. */
  measure(ms) {
    this.windowMs += ms
    if (++this.windowFrames < WINDOW_FRAMES) return
    const load = this.windowMs / (WINDOW_FRAMES * FRAME_MS)
    this.windowFrames = 0
    this.windowMs = 0
    this.slowWindows = load > MAX_LOAD ? this.slowWindows + 1 : 0
    if (this.slowWindows === 2) this.port.postMessage({ type: "overload", load })
  }

  pull(output) {
    for (let i = 0; i < BLOCK; i++) {
      output[i] = this.output[(this.outputStart + i) % this.output.length]
    }
    this.outputStart = (this.outputStart + BLOCK) % this.output.length
    this.outputLength -= BLOCK
  }
}

registerProcessor("orbital-dfn3", Dfn3Processor)
