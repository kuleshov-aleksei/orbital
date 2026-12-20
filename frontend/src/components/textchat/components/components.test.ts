import { describe, expect, it } from "vitest"
import { checkModalValues, cleanModalValue } from "./modalValues"
import { galleryAttachmentIds } from "./context"
import type { TextComponent, TextModalInput } from "@/types/textChat"

const short: TextModalInput = {
  custom_id: "name",
  label: "Name",
  style: "short",
  required: true,
  min_length: 2,
  max_length: 5,
}
const notes: TextModalInput = {
  custom_id: "notes",
  label: "Notes",
  style: "paragraph",
  required: false,
}

describe("bot form checks", () => {
  it("cleans values the way the server keeps them", () => {
    expect(cleanModalValue(short, "  Bo\n  B ")).toBe("Bo B")
    expect(cleanModalValue(notes, "  line\nline  ")).toBe("line\nline")
  })

  it("reports required, too short and too long fields", () => {
    expect(checkModalValues([short, notes], { name: "  " })).toEqual({
      name: "This field is required.",
    })
    expect(checkModalValues([short], { name: "B" })).toEqual({
      name: "Enter at least 2 characters.",
    })
    expect(checkModalValues([short], { name: "Bobby B" })).toEqual({
      name: "Enter at most 5 characters.",
    })
    // Characters, not UTF-16 units.
    expect(checkModalValues([short], { name: "😀😀😀" })).toEqual({})
    expect(checkModalValues([short, notes], { name: "Bo" })).toEqual({})
  })
})

describe("media galleries", () => {
  it("lists the files every gallery shows, however deep", () => {
    const comps: TextComponent[] = [
      { type: "media_gallery", items: [{ attachment_id: "a" }] },
      {
        type: "container",
        children: [
          { type: "text", content: "hi" },
          { type: "media_gallery", items: [{ attachment_id: "b" }, { attachment_id: "c" }] },
        ],
      },
    ]
    expect([...galleryAttachmentIds(comps)]).toEqual(["a", "b", "c"])
    expect(galleryAttachmentIds(undefined).size).toBe(0)
  })
})
