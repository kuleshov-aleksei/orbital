package service

import (
	"bytes"
	"encoding/binary"
	"time"
)

// soundDurationMs measures a stored clip (format "ogg" or "mp3"). It returns
// 0 when the length can't be read from the file.
func soundDurationMs(data []byte, format string) int64 {
	switch format {
	case "ogg":
		return oggDuration(data).Milliseconds()
	case "mp3":
		return mp3Duration(data).Milliseconds()
	}
	return 0
}

// oggDuration returns the playback length of an Ogg Opus or Ogg Vorbis file
// from the granule position of its last page, or 0 when it can't tell.
func oggDuration(data []byte) time.Duration {
	var (
		rate, preSkip int64
		last          int64 = -1
		serial        uint32
		first         = true
	)
	for off := 0; off+27 <= len(data); {
		if string(data[off:off+4]) != "OggS" {
			return 0
		}
		nSeg := int(data[off+26])
		body := off + 27 + nSeg
		if body > len(data) {
			return 0
		}
		size := 0
		for _, s := range data[off+27 : body] {
			size += int(s)
		}
		end := body + size
		if end > len(data) {
			return 0
		}
		pageSerial := binary.LittleEndian.Uint32(data[off+14:])
		granule := int64(binary.LittleEndian.Uint64(data[off+6:]))
		payload := data[body:end]
		if first {
			first = false
			serial = pageSerial
			switch {
			case len(payload) >= 12 && string(payload[:8]) == "OpusHead":
				rate = soundboardSampleRate // Opus granules always count 48 kHz samples
				preSkip = int64(binary.LittleEndian.Uint16(payload[10:12]))
			case len(payload) >= 16 && string(payload[:7]) == "\x01vorbis":
				rate = int64(binary.LittleEndian.Uint32(payload[12:16]))
			default:
				return 0
			}
		} else if pageSerial == serial && granule >= 0 { // -1: no packet ends on this page
			last = granule
		}
		off = end
	}
	if rate <= 0 || last <= preSkip {
		return 0
	}
	return time.Duration(last-preSkip) * time.Second / time.Duration(rate)
}

// mp3Frame is what an MPEG audio frame header tells about its frame.
type mp3Frame struct {
	size, samples, rate int
}

var (
	mp3BitratesV1 = [3][15]int{ // layer I, II, III; kbit/s by index (0 = free format)
		{0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448},
		{0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384},
		{0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320},
	}
	mp3BitratesV2 = [3][15]int{ // MPEG 2 and 2.5
		{0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256},
		{0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160},
		{0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160},
	}
	mp3SampleRates = map[uint32][3]int{ // by version bits
		3: {44100, 48000, 32000}, // MPEG 1
		2: {22050, 24000, 16000}, // MPEG 2
		0: {11025, 12000, 8000},  // MPEG 2.5
	}
)

// parseMP3Header decodes a 4-byte MPEG audio frame header. Free-format and
// reserved values are refused.
func parseMP3Header(h uint32) (mp3Frame, bool) {
	if h>>21 != 0x7FF {
		return mp3Frame{}, false
	}
	version := (h >> 19) & 3
	layerBits := (h >> 17) & 3
	bitrateIdx := (h >> 12) & 0xF
	rateIdx := (h >> 10) & 3
	padding := int((h >> 9) & 1)
	rates, ok := mp3SampleRates[version]
	if !ok || layerBits == 0 || bitrateIdx == 0 || bitrateIdx == 15 || rateIdx == 3 {
		return mp3Frame{}, false
	}
	layer := 4 - int(layerBits) // 1, 2 or 3
	table := mp3BitratesV1
	if version != 3 {
		table = mp3BitratesV2
	}
	bitrate := table[layer-1][bitrateIdx] * 1000
	rate := rates[rateIdx]

	var samples, size int
	switch {
	case layer == 1:
		samples = 384
		size = (12*bitrate/rate + padding) * 4
	case layer == 3 && version != 3:
		samples = 576
		size = 72*bitrate/rate + padding
	default:
		samples = 1152
		size = 144*bitrate/rate + padding
	}
	return mp3Frame{size: size, samples: samples, rate: rate}, size > 4
}

// mp3Duration adds up the samples of every frame (works for CBR and VBR). A
// leading Xing/Info/VBRI frame carries no audio and isn't counted. Returns 0
// when no frame is found.
func mp3Duration(data []byte) time.Duration {
	off := 0
	if len(data) >= 10 && string(data[:3]) == "ID3" { // ID3v2 tag, syncsafe size
		off = 10 + (int(data[6]&0x7F)<<21 | int(data[7]&0x7F)<<14 | int(data[8]&0x7F)<<7 | int(data[9]&0x7F))
		if data[5]&0x10 != 0 { // footer
			off += 10
		}
	}
	var samples int64
	rate, frames := 0, 0
	for off+4 <= len(data) {
		fr, ok := parseMP3Header(binary.BigEndian.Uint32(data[off:]))
		if ok && frames == 0 {
			// Before the first frame, a sync word may be chance: require the
			// next header to be valid too (or the data to end right there).
			next := off + fr.size
			if next+4 <= len(data) {
				_, ok = parseMP3Header(binary.BigEndian.Uint32(data[next:]))
			} else {
				ok = next == len(data)
			}
		}
		if !ok {
			if frames == 0 {
				off++ // still looking for the first frame
				continue
			}
			break // trailing tags (ID3v1 "TAG", APE)
		}
		if off+fr.size > len(data) {
			break
		}
		frame := data[off : off+fr.size]
		frames++
		if frames == 1 {
			rate = fr.rate
			head := frame[:min(len(frame), 64)]
			if bytes.Contains(head, []byte("Xing")) || bytes.Contains(head, []byte("Info")) || bytes.Contains(head, []byte("VBRI")) {
				off += fr.size
				continue
			}
		}
		samples += int64(fr.samples)
		off += fr.size
	}
	if rate == 0 || samples == 0 {
		return 0
	}
	return time.Duration(samples) * time.Second / time.Duration(rate)
}
