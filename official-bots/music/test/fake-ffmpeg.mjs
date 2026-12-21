#!/usr/bin/env node
// Stands in for ffmpeg in feeder.test.ts: reads raw frames of the size after
// -s from stdin and writes one access unit per frame (AUD, then an IDR NAL
// whose payload is the frame's first byte), as `-f h264` with AUDs would.
const args = process.argv.slice(2)
const [w, h] = args[args.indexOf("-s") + 1].split("x").map(Number)
const frameBytes = w * h * 4
let have = 0
let first = -1
process.stdin.on("data", (chunk) => {
  for (let i = 0; i < chunk.length; ) {
    if (have === 0) first = chunk[i]
    const take = Math.min(frameBytes - have, chunk.length - i)
    have += take
    i += take
    if (have === frameBytes) {
      process.stdout.write(Buffer.from([0, 0, 0, 1, 0x09, 0xf0, 0, 0, 0, 1, 0x65, first]))
      have = 0
    }
  }
})
process.stdin.on("end", () => process.exit(0))
