import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { AndroidShareReceiver } from "./AndroidShareReceiver";
import { useAuthStore } from "../stores/useAuthStore";

vi.mock("../stores/useAuthStore", () => ({ useAuthStore: vi.fn() }));

function NewProbe() {
  const location = useLocation();
  return <div data-testid="new">{JSON.stringify(location.state)}</div>;
}

function renderReceiver() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <AndroidShareReceiver />
      <Routes>
        <Route path="/" element={<div>home</div>} />
        <Route path="/new" element={<NewProbe />} />
      </Routes>
    </MemoryRouter>,
  );
}

const take = vi.fn<() => string | null>();

function signedIn(value: boolean) {
  vi.mocked(useAuthStore).mockImplementation(((selector: (s: { isAuthenticated: boolean }) => unknown) =>
    selector({ isAuthenticated: value })) as never);
}

beforeEach(() => {
  take.mockReset().mockReturnValue(null);
  (window as unknown as { NotesShare?: { take: typeof take } }).NotesShare = { take };
});

afterEach(() => {
  delete (window as unknown as { NotesShare?: unknown }).NotesShare;
});

describe("AndroidShareReceiver", () => {
  it("opens a new note with what was shared while the app was closed", () => {
    signedIn(true);
    take.mockReturnValueOnce(JSON.stringify({ text: "https://a.io", subject: "A" }));

    renderReceiver();

    expect(JSON.parse(screen.getByTestId("new").textContent!)).toEqual({
      sharedNote: { title: "A", content: '<p><a href="https://a.io">https://a.io</a></p>' },
    });
  });

  it("opens a new note when something is shared while the app is open", () => {
    signedIn(true);
    renderReceiver();
    expect(screen.getByText("home")).toBeInTheDocument();

    take.mockReturnValueOnce(JSON.stringify({ text: "hola" }));
    act(() => {
      window.dispatchEvent(new Event("notes-share"));
    });

    expect(screen.getByTestId("new")).toHaveTextContent('"title":"hola"');
  });

  it("keeps the shared text until the user signs in", () => {
    signedIn(false);
    renderReceiver();
    expect(take).not.toHaveBeenCalled();
  });

  it("does nothing outside Android (no bridge)", () => {
    delete (window as unknown as { NotesShare?: unknown }).NotesShare;
    signedIn(true);
    renderReceiver();
    expect(screen.getByText("home")).toBeInTheDocument();
  });

  it("ignores a malformed payload", () => {
    signedIn(true);
    take.mockReturnValueOnce("not json");
    renderReceiver();
    expect(screen.getByText("home")).toBeInTheDocument();
  });
});
