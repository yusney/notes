import { describe, expect, it } from "vitest";
import { previewText } from "./notePreview";

describe("previewText", () => {
  it("strips tags and joins blocks with a space", () => {
    expect(previewText("<p>Hola</p><p>mundo</p>")).toBe("Hola mundo");
  });

  it("decodes the entities the editor writes", () => {
    expect(previewText("<p>Tom &amp; Jerry&nbsp;&lt;3 &#233;&#x41;</p>")).toBe("Tom & Jerry <3 éA");
  });

  it("keeps unknown entities as written and cuts at the limit", () => {
    expect(previewText("&foo; abc", 7)).toBe("&foo; a");
  });

  it("is empty for an empty body", () => {
    expect(previewText("<p></p>")).toBe("");
  });
});
