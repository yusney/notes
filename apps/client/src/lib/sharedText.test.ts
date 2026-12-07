import { describe, it, expect } from "vitest";
import { sharedTextToNote } from "./sharedText";

describe("sharedTextToNote", () => {
  it("a link shared from the browser: page title as title, clickable link as content", () => {
    expect(sharedTextToNote({ text: "https://example.com/articulo?id=1", subject: "Un artículo" })).toEqual({
      title: "Un artículo",
      content: '<p><a href="https://example.com/articulo?id=1">https://example.com/articulo?id=1</a></p>',
    });
  });

  it("a bare link without subject uses the site as title", () => {
    expect(sharedTextToNote({ text: "https://www.example.com/x" }).title).toBe("www.example.com");
  });

  it("plain text: first line as title, each line as a paragraph, HTML escaped", () => {
    expect(sharedTextToNote({ text: "Comprar pan\n\nleche & <huevos>" })).toEqual({
      title: "Comprar pan",
      content: "<p>Comprar pan</p><p>leche &amp; &lt;huevos&gt;</p>",
    });
  });

  it("links inside a sentence become clickable", () => {
    expect(sharedTextToNote({ text: "Mirá esto https://a.io/b ahora" }).content).toBe(
      '<p>Mirá esto <a href="https://a.io/b">https://a.io/b</a> ahora</p>',
    );
  });

  it("long first lines are cut for the title", () => {
    const title = sharedTextToNote({ text: "x".repeat(300) }).title;
    expect(title).toHaveLength(100);
    expect(title.endsWith("…")).toBe(true);
  });

  it("empty text still gives a valid note", () => {
    expect(sharedTextToNote({ text: "   " })).toEqual({ title: "Nota compartida", content: "" });
  });
});
