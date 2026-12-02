package chatstore

import (
	"regexp"
	"strings"
)

// Keep in sync with FENCE_OPEN_RE / FENCE_CLOSE_RE and Parser.tryCode in
// frontend/src/utils/messageMarkup.ts.
var (
	fenceOpenRe  = regexp.MustCompile("^ {0,3}```[\\w+#.-]{0,20}\\s*$")
	fenceCloseRe = regexp.MustCompile("```\\s*$")
)

// codeMask marks the bytes of s that the frontend renders as code: fenced
// ``` blocks (an unclosed fence runs to the end) and inline `code` spans.
// Text in code is literal, so mentions in it don't ping and links in it get
// no preview.
func codeMask(s string) []bool {
	mask := make([]bool, len(s))
	if !strings.Contains(s, "`") {
		return mask
	}
	lines := strings.SplitAfter(s, "\n")
	pos := 0
	para := -1 // start of the current run of non-fence lines
	flush := func(end int) {
		if para >= 0 {
			inlineCodeMask(s, para, end, mask)
			para = -1
		}
	}
	for i := 0; i < len(lines); i++ {
		if !fenceOpenRe.MatchString(fenceLine(lines[i])) {
			if para < 0 {
				para = pos
			}
			pos += len(lines[i])
			continue
		}
		flush(pos)
		start := pos
		pos += len(lines[i])
		for i++; i < len(lines); i++ {
			pos += len(lines[i])
			if fenceCloseRe.MatchString(fenceLine(lines[i])) {
				break
			}
		}
		for j := start; j < pos; j++ {
			mask[j] = true
		}
	}
	flush(pos)
	return mask
}

// fenceLine is a line without its newline and quote marker (fences may sit
// inside a "> " quote).
func fenceLine(line string) string {
	line = strings.TrimSuffix(line, "\n")
	if line == ">" {
		return ""
	}
	return strings.TrimPrefix(line, "> ")
}

// inlineCodeMask marks `code` spans in s[from:to]: a backtick run closes on
// the next run of the same length; a backslash escapes the next character.
func inlineCodeMask(s string, from, to int, mask []bool) {
	run := func(i int) int {
		n := 0
		for i+n < to && s[i+n] == '`' {
			n++
		}
		return n
	}
	for i := from; i < to; {
		switch s[i] {
		case '\\':
			i += 2
		case '`':
			open := run(i)
			end := -1
			for j := i + open; j < to; {
				if s[j] != '`' {
					j++
					continue
				}
				n := run(j)
				if n == open {
					end = j + n
					break
				}
				j += n
			}
			if end < 0 {
				i += open
				continue
			}
			for k := i; k < end; k++ {
				mask[k] = true
			}
			i = end
		default:
			i++
		}
	}
}
