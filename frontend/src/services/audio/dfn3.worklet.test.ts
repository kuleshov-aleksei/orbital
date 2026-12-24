import { beforeEach, describe, expect, it, vi } from "vitest"

const BLOCK = 128
const FRAME = 480
/** Silence the queue starts with, see the worklet. */
const DELAY = 448

interface Worklet {
  port: { postMessage: ReturnType<typeof vi.fn>; onmessage: (e: { data: unknown }) => void }
  process(inputs: Float32Array[][], outputs: Float32Array[][]): boolean
}

let create: () => Worklet
let processFrame: (input: Float32Array, output: Float32Array) => number

/** Stands in for dfn3.wasm: same exports, `processFrame` as the model. */
function fakeExports() {
  const memory = { buffer: new ArrayBuffer(65536) }
  const input = 1024
  const output = 1024 + FRAME * 4
  return {
    memory,
    dfn3_alloc: () => 8192,
    dfn3_create: () => 1,
    dfn3_frame_size: () => FRAME,
    dfn3_input: () => input,
    dfn3_output: () => output,
    dfn3_process: () =>
      processFrame(
        new Float32Array(memory.buffer, input, FRAME),
        new Float32Array(memory.buffer, output, FRAME),
      ),
  }
}

beforeEach(async () => {
  vi.resetModules()
  processFrame = (input, output) => {
    output.set(input)
    return 1
  }
  vi.stubGlobal(
    "AudioWorkletProcessor",
    class {
      port = { postMessage: vi.fn(), onmessage: null }
    },
  )
  vi.stubGlobal("registerProcessor", (_name: string, Processor: new (o: unknown) => Worklet) => {
    create = () =>
      new Processor({ processorOptions: { module: {}, model: new ArrayBuffer(8), limitDb: 45 } })
  })
  vi.spyOn(WebAssembly, "Instance").mockImplementation(function () {
    return { exports: fakeExports() } as unknown as WebAssembly.Instance
  })
  // @ts-expect-error plain JS without types, it only registers itself
  await import("./dfn3.worklet.js")
})

/** Feeds 1, 2, 3, … and returns everything that came out. */
function run(worklet: Worklet, blocks: number, from = 0): number[] {
  const all: number[] = []
  for (let b = 0; b < blocks; b++) {
    const input = Float32Array.from({ length: BLOCK }, (_, i) => from + b * BLOCK + i + 1)
    const output = new Float32Array(BLOCK)
    worklet.process([[input]], [[output]])
    all.push(...output)
  }
  return all
}

describe("dfn3 worklet", () => {
  it("returns every sample once, in order, after a fixed delay", () => {
    const worklet = create()
    expect(worklet.port.postMessage).toHaveBeenCalledWith({ type: "ready" })

    const out = run(worklet, 200)

    expect(out.slice(0, DELAY).every((x) => x === 0)).toBe(true)
    expect(out.slice(DELAY)).toEqual(Array.from({ length: 200 * BLOCK - DELAY }, (_, i) => i + 1))
  })

  it("passes the microphone through when the model fails, and says so once", () => {
    const worklet = create()
    processFrame = () => 0
    run(worklet, 4)

    expect(run(worklet, 2, 1000)).toEqual(Array.from({ length: 256 }, (_, i) => 1001 + i))
    const errors = worklet.port.postMessage.mock.calls.filter(([m]) => m.type === "error")
    expect(errors).toHaveLength(1)
  })

  it("reports an overload after two slow windows in a row, once", () => {
    let now = 0
    vi.spyOn(Date, "now").mockImplementation(() => now)
    let frameMs = 8
    processFrame = () => {
      now += frameMs
      return 1
    }
    const worklet = create()
    const overloads = () =>
      worklet.port.postMessage.mock.calls.filter(([m]) => m.type === "overload").length
    const window = () => run(worklet, (200 * FRAME) / BLOCK)

    window()
    frameMs = 2
    window()
    frameMs = 8
    window()
    expect(overloads()).toBe(0)
    window()
    expect(overloads()).toBe(1)
    window()
    expect(overloads()).toBe(1)
  })

  it("stops when destroyed", () => {
    const worklet = create()
    worklet.port.onmessage({ data: "destroy" })
    expect(worklet.process([[new Float32Array(BLOCK)]], [[new Float32Array(BLOCK)]])).toBe(false)
  })
})
