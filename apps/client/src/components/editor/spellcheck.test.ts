import { Editor } from "@tiptap/react";
import { afterEach, describe, expect, it } from "vitest";
import { editorExtensions } from "./extensions";

/**
 * The webview's spell checker underlines prose, not code: code blocks and inline code
 * opt out with spellcheck="false". That attribute is display-only and never reaches
 * the stored HTML, so loading a note doesn't make it look edited.
 */
const CONTENT =
  '<p>Texto con <code>Console.WriteLine</code></p>' +
  '<pre><code class="language-sql">SELECT * FROM Products;</code></pre>';

let editor: Editor | null = null;
afterEach(() => editor?.destroy());

describe("spell checking in the editor", () => {
  it("is turned off inside code blocks", () => {
    editor = new Editor({ extensions: editorExtensions, content: CONTENT });
    expect(editor.view.dom.querySelector("pre")?.getAttribute("spellcheck")).toBe("false");
  });

  it("is turned off inside inline code, and stays on for the prose around it", () => {
    editor = new Editor({ extensions: editorExtensions, content: CONTENT });
    const code = editor.view.dom.querySelector("p code");
    const codeText = [...(code?.querySelectorAll("*") ?? []), code].find(
      (el) => el?.firstChild?.nodeType === Node.TEXT_NODE,
    );
    expect(codeText?.textContent).toBe("Console.WriteLine");
    expect(codeText?.closest('[spellcheck="false"]')).not.toBeNull();
    expect(editor.view.dom.querySelector("p")?.closest('[spellcheck="false"]')).toBeNull();
  });

  it("keeps the spellcheck attribute out of the stored HTML", () => {
    editor = new Editor({ extensions: editorExtensions, content: CONTENT });
    expect(editor.getHTML()).toBe(CONTENT);
  });
});
