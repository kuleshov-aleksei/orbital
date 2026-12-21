// Splits an H.264 Annex-B byte stream (what ffmpeg writes with `-f h264`)
// into access units, one per video frame. ffmpeg inserts an access unit
// delimiter (AUD, NAL type 9) before every frame (`h264_metadata=aud=insert`),
// so a frame is everything from one AUD to the next. Pure; unit-tested.

const NAL_IDR = 5
const NAL_AUD = 9

export interface AccessUnit {
  /** The frame's NAL units with their start codes (Annex-B), starting with the AUD. */
  data: Uint8Array
  /** Holds an IDR slice: a decoder can start here. */
  key: boolean
}

export class AnnexBSplitter {
  private buf: Uint8Array = new Uint8Array(0)
  /** Offset of the current access unit's AUD start code in buf, or -1 before the first. */
  private auStart = -1
  /** Where the next start-code search begins (bytes before it were scanned). */
  private scanFrom = 0
  private key = false

  /** Feeds bytes; returns the access units completed by them (the last one waits for the next AUD or flush). */
  push(chunk: Uint8Array): AccessUnit[] {
    this.buf = concat(this.buf, chunk)
    const out: AccessUnit[] = []
    const b = this.buf
    // A start code is 00 00 01 (a 4-byte one is 00 00 00 01: the extra zero
    // belongs in front). Stop 3 bytes early: the NAL header byte must be here.
    let i = this.scanFrom
    for (; i + 3 < b.length; i++) {
      if (b[i] !== 0 || b[i + 1] !== 0 || b[i + 2] !== 1) continue
      const type = b[i + 3]! & 0x1f
      const codeStart = i > 0 && b[i - 1] === 0 ? i - 1 : i
      if (type === NAL_AUD) {
        if (this.auStart >= 0) out.push({ data: b.slice(this.auStart, codeStart), key: this.key })
        this.auStart = codeStart
        this.key = false
      } else if (type === NAL_IDR) {
        this.key = true
      }
      i += 3
    }
    this.scanFrom = i
    // Drop what was emitted (or junk before the first AUD) to keep the buffer small.
    const keepFrom = this.auStart >= 0 ? this.auStart : Math.max(0, this.scanFrom - 3)
    if (keepFrom > 0) {
      this.buf = this.buf.slice(keepFrom)
      this.scanFrom -= keepFrom
      if (this.auStart >= 0) this.auStart = 0
    }
    return out
  }

  /** The stream ended: the last access unit is complete. */
  flush(): AccessUnit[] {
    const out: AccessUnit[] = []
    if (this.auStart >= 0 && this.buf.length > this.auStart) out.push({ data: this.buf.slice(this.auStart), key: this.key })
    this.buf = new Uint8Array(0)
    this.auStart = -1
    this.scanFrom = 0
    this.key = false
    return out
  }
}

function concat(a: Uint8Array, b: Uint8Array): Uint8Array {
  // A copy, never a view: Buffer#slice (what a pipe gives) shares memory,
  // often Node's buffer pool, and every access unit is cut from this buffer
  // and transferred to another thread, which needs a buffer of its own.
  if (a.length === 0) return new Uint8Array(b)
  const out = new Uint8Array(a.length + b.length)
  out.set(a, 0)
  out.set(b, a.length)
  return out
}
