/**
 * Secret block: a part of a note encrypted in the client.
 *
 * The node stores ONLY the ciphertext (`data-secret-block="v1:…"`); the plaintext lives in the
 * node view's React state while the block is revealed and never reaches the document, the
 * stored HTML, the API, search or MCP. Encryption uses the user's master key from
 * `useSecretKeyStore`. The tag is a `div` so stored HTML that starts with a secret block is
 * still recognised as HTML (see STORED_HTML in extensions.tsx).
 */
import { Node, mergeAttributes, ReactNodeViewRenderer, type Editor } from "@tiptap/react";
import { SecretBlockView } from "./SecretBlockView";

export const SECRET_BLOCK_ATTRIBUTE = "data-secret-block";

/** Insert an empty secret block at the selection. */
export function insertSecretBlock(editor: Editor): boolean {
  return editor.chain().focus().insertContent({ type: "secretBlock" }).run();
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
}

export const SecretBlock = Node.create({
  name: "secretBlock",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      ciphertext: {
        default: null,
        parseHTML: (element) => element.getAttribute(SECRET_BLOCK_ATTRIBUTE) || null,
        renderHTML: (attributes) => ({ [SECRET_BLOCK_ATTRIBUTE]: attributes.ciphertext ?? "" }),
      },
    };
  },

  parseHTML() {
    return [{ tag: `div[${SECRET_BLOCK_ATTRIBUTE}]` }];
  },

  renderHTML({ HTMLAttributes }) {
    return ["div", mergeAttributes({ class: "secret-block" }, HTMLAttributes)];
  },

  addStorage() {
    return {
      // tiptap-markdown: keep the block as raw HTML when a note is serialised to Markdown.
      markdown: {
        serialize(
          state: { write: (text: string) => void; closeBlock: (node: unknown) => void },
          node: { attrs: { ciphertext: string | null } },
        ) {
          const ciphertext = escapeAttribute(node.attrs.ciphertext ?? "");
          state.write(`<div class="secret-block" ${SECRET_BLOCK_ATTRIBUTE}="${ciphertext}"></div>`);
          state.closeBlock(node);
        },
        parse: {},
      },
    };
  },

  addNodeView() {
    return ReactNodeViewRenderer(SecretBlockView);
  },
});
