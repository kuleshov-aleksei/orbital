// Frame slots shared between the render worker and the feeder (feeder.ts):
// a few SharedArrayBuffers, each one RGBA frame. The render worker owns the
// free list: it takes a slot, copies a frame in and hands the slot number to
// the feeder, which gives it back once ffmpeg has the bytes. No slot free
// means the encoder is behind: the frame is skipped, not queued.

export class SlotRing {
  readonly buffers: SharedArrayBuffer[]
  private readonly free: number[]
  private readonly isFree: boolean[]

  /** `count` new slots of `bytes`, or the slots another thread made (`buffers`). */
  constructor(count: number, bytes: number)
  constructor(buffers: SharedArrayBuffer[])
  constructor(a: number | SharedArrayBuffer[], bytes = 0) {
    this.buffers = typeof a === "number" ? Array.from({ length: a }, () => new SharedArrayBuffer(bytes)) : a
    this.free = this.buffers.map((_, i) => i)
    this.isFree = this.buffers.map(() => true)
  }

  /** A free slot, or null when every slot is with the feeder. */
  take(): number | null {
    const slot = this.free.shift()
    if (slot === undefined) return null
    this.isFree[slot] = false
    return slot
  }

  /** Gives a slot back; one already free (or unknown) is ignored. */
  release(slot: number) {
    if (this.isFree[slot] !== false) return
    this.isFree[slot] = true
    this.free.push(slot)
  }

  view(slot: number): Uint8Array {
    return new Uint8Array(this.buffers[slot]!)
  }

  /** Slots with the feeder. */
  get inFlight(): number {
    return this.buffers.length - this.free.length
  }
}
