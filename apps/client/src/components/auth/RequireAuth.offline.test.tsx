import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { RequireAuth } from "./AuthProvider";
import { useAuthStore } from "../../stores/useAuthStore";
import { useConnectivityStore } from "../../stores/useConnectivityStore";

function renderGate() {
  return render(
    <MemoryRouter initialEntries={["/"]}>
      <Routes>
        <Route path="/login" element={<div>Login page</div>} />
        <Route path="/" element={<RequireAuth><div>Protected content</div></RequireAuth>} />
      </Routes>
    </MemoryRouter>,
  );
}

let retryConnection: ReturnType<typeof vi.fn<() => Promise<void>>>;

beforeEach(() => {
  retryConnection = vi.fn<() => Promise<void>>().mockResolvedValue(undefined);
  useAuthStore.setState({ isAuthenticated: false, isInitialized: true, user: null, accessToken: null, retryConnection });
  useConnectivityStore.setState({ isOffline: true });
});

afterEach(() => {
  vi.useRealTimers();
  useConnectivityStore.setState({ isOffline: false });
});

describe("RequireAuth without network", () => {
  it("shows 'Sin conexión' with 'Reintentar' instead of the login when the session could not be checked", () => {
    renderGate();

    expect(screen.getByRole("heading", { name: "Sin conexión" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Reintentar" })).toBeInTheDocument();
    expect(screen.queryByText("Login page")).not.toBeInTheDocument();
  });

  it("'Reintentar' tries to reach the server again", async () => {
    renderGate();

    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }));

    expect(retryConnection).toHaveBeenCalled();
  });

  it("retries by itself when the device is back online", () => {
    renderGate();

    act(() => { window.dispatchEvent(new Event("online")); });

    expect(retryConnection).toHaveBeenCalled();
  });

  it("enters the app once the session is restored", () => {
    renderGate();

    act(() => {
      useAuthStore.setState({ isAuthenticated: true });
      useConnectivityStore.setState({ isOffline: false });
    });

    expect(screen.getByText("Protected content")).toBeInTheDocument();
  });

  it("still goes to the login when online and signed out", () => {
    useConnectivityStore.setState({ isOffline: false });

    renderGate();

    expect(screen.getByText("Login page")).toBeInTheDocument();
  });
});
