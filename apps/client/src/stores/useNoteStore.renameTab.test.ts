import { describe, it, expect, vi, beforeEach } from "vitest";
import { useNoteStore } from "./useNoteStore";
import { ApiClientError } from "../api/client";

const TABS = [
  { id: "t1", name: "Viejo", noteCount: 4 },
  { id: "t2", name: "Otro", noteCount: 1 },
];

beforeEach(() => {
  useNoteStore.setState({ tabs: TABS.map((t) => ({ ...t })), error: null });
});

describe("useNoteStore.updateTab (rename a space)", () => {
  it("renames the space keeping its note count", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204, json: async () => null });
    global.fetch = fetchMock;

    await useNoteStore.getState().updateTab("t1", "  Nuevo ");

    const [url, init] = fetchMock.mock.calls[0];
    expect(String(url)).toContain("/api/tabs/t1");
    expect(init.method).toBe("PUT");
    expect(JSON.parse(init.body)).toEqual({ name: "Nuevo" });
    expect(useNoteStore.getState().tabs).toEqual([
      { id: "t1", name: "Nuevo", noteCount: 4 },
      { id: "t2", name: "Otro", noteCount: 1 },
    ]);
  });

  it("keeps the old name and rejects when the name is taken", async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false, status: 409, json: async () => ({ errors: ["A tab with that name already exists."] }),
    });

    await expect(useNoteStore.getState().updateTab("t1", "Otro")).rejects.toBeInstanceOf(ApiClientError);
    expect(useNoteStore.getState().tabs[0].name).toBe("Viejo");
  });
});
