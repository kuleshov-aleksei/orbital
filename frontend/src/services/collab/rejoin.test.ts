import { describe, expect, it } from "vitest"
import { planRejoin } from "./rejoin"

describe("planRejoin", () => {
  it("adopts when we had nothing unsaved", () => {
    expect(
      planRejoin({ ourContent: "v1", knownStored: "v1", serverContent: "v2", freshContent: "v2" }),
    ).toBe("adopt")
  })

  it("carries our edits when nothing changed meanwhile", () => {
    expect(
      planRejoin({
        ourContent: "v1 + mine",
        knownStored: "v1",
        serverContent: "v1",
        freshContent: "v1",
      }),
    ).toBe("carry")
  })

  it("never carries over a newer stored version", () => {
    expect(
      planRejoin({
        ourContent: "v1 + mine",
        knownStored: "v1",
        serverContent: "v2",
        freshContent: "v2",
      }),
    ).toBe("conflict")
  })

  it("never carries over unsaved edits of a live session", () => {
    expect(
      planRejoin({
        ourContent: "v1 + mine",
        knownStored: "v1",
        serverContent: "v1",
        freshContent: "v1 + theirs",
      }),
    ).toBe("conflict")
  })
})
