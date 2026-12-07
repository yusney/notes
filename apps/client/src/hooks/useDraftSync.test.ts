import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";
import { useDraftSync } from "./useDraftSync";
import { useNoteStore } from "../stores/useNoteStore";

beforeEach(() => {
  useNoteStore.setState({ syncDrafts: vi.fn().mockResolvedValue(undefined) });
});

describe("useDraftSync", () => {
  it("pushes pending drafts when the connection comes back", () => {
    renderHook(() => useDraftSync(true));

    window.dispatchEvent(new Event("online"));

    expect(useNoteStore.getState().syncDrafts).toHaveBeenCalledOnce();
  });

  it("does nothing while signed out", () => {
    renderHook(() => useDraftSync(false));

    window.dispatchEvent(new Event("online"));

    expect(useNoteStore.getState().syncDrafts).not.toHaveBeenCalled();
  });

  it("stops listening after unmount", () => {
    const { unmount } = renderHook(() => useDraftSync(true));
    unmount();

    window.dispatchEvent(new Event("online"));

    expect(useNoteStore.getState().syncDrafts).not.toHaveBeenCalled();
  });
});
