import { Editor, EditorContent } from "@tiptap/react";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/client")>()),
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

import { apiClient } from "../../api/client";
import { createSecretKeyMaterial, decryptSecret, encryptSecret } from "../../lib/secretCrypto";
import { useSecretKeyStore } from "../../stores/useSecretKeyStore";
import { editorExtensions, viewerExtensions } from "./extensions";
import { SECRET_BLOCK_ENCRYPT_DELAY_MS, SecretBlockView } from "./SecretBlockView";
import { insertSecretBlock } from "./secretBlock";
import { settledSecretHtml, settleSecretBlocks } from "./secretBlockFlush";

const PASSWORD = "correct horse";

const editors: Editor[] = [];
function create(extensions: typeof editorExtensions, content = "") {
  const editor = new Editor({ extensions, content });
  editors.push(editor);
  return editor;
}

afterEach(() => {
  editors.splice(0).forEach((e) => e.destroy());
  useSecretKeyStore.getState().reset();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe.each([
  ["editor", editorExtensions],
  ["viewer", viewerExtensions],
])("secret block HTML in the %s", (_name, extensions) => {
  it("keeps only the ciphertext and loads back unchanged, even as the first block", () => {
    const stored = '<div class="secret-block" data-secret-block="v1:aXY=:Y3Q="></div><p>after</p>';
    expect(create(extensions, stored).getHTML()).toBe(stored);
  });
});

describe("pasting a copied secret block", () => {
  it("keeps the block and its ciphertext", () => {
    // jsdom has no ClipboardEvent; pasteHTML only needs one to exist.
    vi.stubGlobal("ClipboardEvent", class extends Event {
      clipboardData = null;
    });
    const editor = create(editorExtensions, "<p>x</p>");
    editor.commands.setTextSelection(2);
    editor.view.pasteHTML('<p>before</p><div data-secret-block="v1:aXY=:Y3Q="></div><p>after</p>');
    expect(editor.getHTML()).toContain('<div class="secret-block" data-secret-block="v1:aXY=:Y3Q="></div>');
  });
});

describe("insertSecretBlock", () => {
  it("inserts an empty secret block with no plaintext in the HTML", () => {
    const editor = create(editorExtensions, "<p>before</p>");
    insertSecretBlock(editor);
    expect(editor.getHTML()).toContain('<div class="secret-block" data-secret-block=""></div>');
  });
});

describe("SecretBlockView", () => {
  let masterKey: CryptoKey;
  let payload: Awaited<ReturnType<typeof createSecretKeyMaterial>>["payload"];

  beforeEach(async () => {
    ({ masterKey, payload } = await createSecretKeyMaterial(PASSWORD, { iterations: 1000 }));
    vi.mocked(apiClient.get).mockResolvedValue(payload as never);
  });

  function renderView(ciphertext: string | null, isEditable: boolean) {
    const updateAttributes = vi.fn();
    const editor = { isEditable } as never;
    renderView.editor = editor;
    const view = (value: string | null) => (
      <SecretBlockView node={{ attrs: { ciphertext: value } } as never} editor={editor} updateAttributes={updateAttributes} />
    );
    const { rerender, unmount } = render(view(ciphertext));
    renderView.rerender = (value: string | null) => rerender(view(value));
    renderView.unmount = unmount;
    return updateAttributes;
  }
  renderView.rerender = (_value: string | null) => {};
  renderView.unmount = () => {};
  renderView.editor = {} as never;

  it("asks for the password when locked, then shows the decrypted text", async () => {
    useSecretKeyStore.setState({ status: "locked", payload });
    renderView(await encryptSecret(masterKey, "pin 1234"), false);

    expect(screen.queryByText("pin 1234")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Mostrar" }));
    fireEvent.change(screen.getByLabelText("Contraseña de bloques secretos"), { target: { value: PASSWORD } });
    fireEvent.click(screen.getByRole("button", { name: "Desbloquear" }));

    expect(await screen.findByText("pin 1234")).toBeTruthy();
    expect(useSecretKeyStore.getState().status).toBe("unlocked");
  });

  it("says so on a wrong password and keeps the text hidden", async () => {
    useSecretKeyStore.setState({ status: "locked", payload });
    renderView(await encryptSecret(masterKey, "pin 1234"), false);

    fireEvent.click(screen.getByRole("button", { name: "Mostrar" }));
    fireEvent.change(screen.getByLabelText("Contraseña de bloques secretos"), { target: { value: "nope" } });
    fireEvent.click(screen.getByRole("button", { name: "Desbloquear" }));

    expect((await screen.findByRole("alert")).textContent).toBe("Contraseña incorrecta.");
    expect(screen.queryByText("pin 1234")).toBeNull();
  });

  it("encrypts edits into the node attribute, never the plaintext", async () => {
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    const updateAttributes = renderView(null, true);

    const textarea = await screen.findByLabelText("Contenido secreto");
    fireEvent.change(textarea, { target: { value: "my secret" } });

    await waitFor(() => expect(updateAttributes).toHaveBeenCalled(), {
      timeout: SECRET_BLOCK_ENCRYPT_DELAY_MS + 2000,
    });
    const { ciphertext } = updateAttributes.mock.calls[updateAttributes.mock.calls.length - 1][0];
    expect(ciphertext).toMatch(/^v1:/);
    expect(ciphertext).not.toContain("my secret");
    expect(await decryptSecret(masterKey, ciphertext)).toBe("my secret");
  });

  it("writes a pending edit before a save goes ahead", async () => {
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    const updateAttributes = renderView(null, true);

    fireEvent.change(await screen.findByLabelText("Contenido secreto"), { target: { value: "typed" } });
    await act(() => settleSecretBlocks(renderView.editor));

    expect(updateAttributes).toHaveBeenCalledTimes(1);
    expect(await decryptSecret(masterKey, updateAttributes.mock.calls[0][0].ciphertext)).toBe("typed");
  });

  it("writes a pending edit when the block goes away", async () => {
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    const updateAttributes = renderView(null, true);

    fireEvent.change(await screen.findByLabelText("Contenido secreto"), { target: { value: "typed" } });
    renderView.unmount();

    await waitFor(() => expect(updateAttributes).toHaveBeenCalledTimes(1));
    expect(await decryptSecret(masterKey, updateAttributes.mock.calls[0][0].ciphertext)).toBe("typed");
  });

  it("settles at once when nothing is pending", async () => {
    await expect(settleSecretBlocks({} as never)).resolves.toEqual([]);
  });

  it("hides the text again when the key locks", async () => {
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    renderView(await encryptSecret(masterKey, "pin 1234"), false);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar" }));
    expect(await screen.findByText("pin 1234")).toBeTruthy();

    act(() => useSecretKeyStore.getState().lock());
    expect(screen.queryByText("pin 1234")).toBeNull();
  });

  it.each([
    ["viewer", false],
    ["editor", true],
  ])("hides revealed text when the %s gets another block's ciphertext", async (_name, editable) => {
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    renderView(await encryptSecret(masterKey, "SECRET-A"), editable);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar" }));
    await waitFor(() => expect(screen.getByLabelText("Contenido secreto")).toBeTruthy());

    act(() => renderView.rerender("v1:other:block"));
    expect(screen.queryByLabelText("Contenido secreto")).toBeNull();
    expect(screen.getByRole("button", { name: "Mostrar" })).toBeTruthy();
  });

  it("drops a pending edit when the block's ciphertext is replaced", async () => {
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    const updateAttributes = renderView(await encryptSecret(masterKey, "SECRET-A"), true);
    fireEvent.click(screen.getByRole("button", { name: "Mostrar" }));
    const textarea = await screen.findByLabelText("Contenido secreto");

    fireEvent.change(textarea, { target: { value: "SECRET-A!" } });
    const other = await encryptSecret(masterKey, "SECRET-B");
    act(() => renderView.rerender(other));
    await new Promise((resolve) => setTimeout(resolve, SECRET_BLOCK_ENCRYPT_DELAY_MS + 300));

    expect(updateAttributes).not.toHaveBeenCalled();
  });

  it("keeps the text open after its own encrypted write comes back", async () => {
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    const updateAttributes = renderView(null, true);
    fireEvent.change(await screen.findByLabelText("Contenido secreto"), { target: { value: "mine" } });
    await waitFor(() => expect(updateAttributes).toHaveBeenCalled(), { timeout: 2000 });

    act(() => renderView.rerender(updateAttributes.mock.calls[0][0].ciphertext));
    expect((screen.getByLabelText("Contenido secreto") as HTMLTextAreaElement).value).toBe("mine");
  });

  it("points to Perfil when no secret password exists yet", () => {
    useSecretKeyStore.setState({ status: "none" });
    renderView(null, true);
    expect(screen.getByText(/Configurá tu contraseña de bloques secretos en Perfil/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Mostrar" })).toBeNull();
  });
});

describe("settledSecretHtml", () => {
  it("keeps the last edit when the editor is destroyed while it is encrypted", async () => {
    const { masterKey, payload } = await createSecretKeyMaterial(PASSWORD, { iterations: 1000 });
    const realEncrypt = useSecretKeyStore.getState().encrypt;
    useSecretKeyStore.setState({
      status: "unlocked",
      payload,
      masterKey,
      // Slower than the editor's teardown, like WebCrypto on a phone.
      encrypt: async (text: string) => {
        await new Promise((resolve) => setTimeout(resolve, 30));
        return encryptSecret(masterKey, text);
      },
    });
    try {
      const editor = new Editor({ extensions: editorExtensions, content: "<p>title</p>" });
      const { unmount } = render(<EditorContent editor={editor} />);
      act(() => {
        insertSecretBlock(editor);
      });
      fireEvent.change(await screen.findByLabelText("Contenido secreto"), { target: { value: "typed" } });

      // Leaving a note tears the block views down before the save on unmount runs.
      unmount();
      const html = settledSecretHtml(editor);
      editor.destroy();

      const ciphertext = /data-secret-block="([^"]+)"/.exec(await html)?.[1] ?? "";
      expect(await decryptSecret(masterKey, ciphertext)).toBe("typed");
      expect(await html).toContain("<p>title</p>");
    } finally {
      useSecretKeyStore.setState({ encrypt: realEncrypt });
    }
  });
});
