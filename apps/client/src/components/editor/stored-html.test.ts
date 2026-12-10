import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { editorExtensions, viewerExtensions } from "./extensions";

/**
 * Stored note content is the editor's own `getHTML()`, all on one line. It must load back
 * unchanged: markdown-it ends an HTML block at a blank line, which used to split a code
 * block with a blank line in two when it followed another block.
 */
const STORED =
  '<h1>H</h1><ul><li><p>a</p></li></ul>' +
  '<pre><code class="language-csharp">var x = 1;\n\nvar y = 2;</code></pre>' +
  '<p>after</p>';

const editors: Editor[] = [];
function create(extensions: typeof editorExtensions, content = "") {
  const editor = new Editor({ extensions, content });
  editors.push(editor);
  return editor;
}
afterEach(() => editors.splice(0).forEach((e) => e.destroy()));

describe.each([
  ["editor", editorExtensions],
  ["viewer", viewerExtensions],
])("stored HTML in the %s", (_name, extensions) => {
  it("loads as initial content without splitting a code block with a blank line", () => {
    expect(create(extensions, STORED).getHTML()).toBe(STORED);
  });

  it("loads through setContent without splitting a code block with a blank line", () => {
    const editor = create(extensions);
    editor.commands.setContent(STORED);
    expect(editor.getHTML()).toBe(STORED);
  });

  it("still renders Markdown content as rich text", () => {
    const editor = create(extensions, "# Title\n\n- item");
    expect(editor.getHTML()).toBe('<h1>Title</h1><ul class="tight" data-tight="true"><li><p>item</p></li></ul>');
  });
});

describe("pasted text in the editor", () => {
  it("is still parsed as Markdown", () => {
    const editor = create(editorExtensions);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const parser = (editor.storage as any).markdown.parser;
    expect(parser.parse("**bold**")).toContain("<strong>bold</strong>");
  });
});
