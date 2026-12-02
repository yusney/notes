import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { DeleteAccountDialog } from "./DeleteAccountDialog";
import { useAuthStore } from "../../stores/useAuthStore";

const navigateMock = vi.fn();
vi.mock("react-router-dom", async () => {
  const actual = await vi.importActual("react-router-dom");
  return { ...actual, useNavigate: () => navigateMock };
});

function renderDialog(requiresPassword: boolean, onClose = vi.fn()) {
  render(
    <MemoryRouter>
      <DeleteAccountDialog open onClose={onClose} requiresPassword={requiresPassword} />
    </MemoryRouter>
  );
  return { onClose };
}

function fetchCalls(fetchMock: ReturnType<typeof vi.fn>) {
  return fetchMock.mock.calls as [string, RequestInit][];
}

function confirmButton() {
  return screen.getByRole("button", { name: /eliminar cuenta/i });
}

let fetchMock: ReturnType<typeof vi.fn>;

beforeEach(() => {
  navigateMock.mockReset();
  fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 204, json: async () => null });
  global.fetch = fetchMock as unknown as typeof fetch;
  useAuthStore.setState({
    user: { id: "u1", name: "Juan", email: "juan@test.com" },
    accessToken: "tok",
    isAuthenticated: true,
    isInitialized: true,
    isLoading: false,
    error: null,
  });
});

afterEach(() => cleanup());

describe("DeleteAccountDialog", () => {
  it("explains that the account and all its data are deleted permanently", () => {
    renderDialog(true);
    expect(screen.getByText(/permanente/i)).toBeInTheDocument();
    expect(screen.getByText(/notas, pestañas, etiquetas y enlaces compartidos/i)).toBeInTheDocument();
  });

  it("local account: requires the current password and sends it to DELETE /api/user", async () => {
    renderDialog(true);
    const password = screen.getByLabelText(/contraseña actual/i);
    expect(confirmButton()).toBeDisabled();

    fireEvent.change(password, { target: { value: "secret-pass" } });
    expect(confirmButton()).toBeEnabled();
    fireEvent.click(confirmButton());

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchCalls(fetchMock)[0];
    expect(url.endsWith("/api/user")).toBe(true);
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(String(init.body))).toEqual({ password: "secret-pass" });
  });

  it("OAuth account: shows no password field and sends no password", async () => {
    renderDialog(false);
    expect(screen.queryByLabelText(/contraseña actual/i)).not.toBeInTheDocument();
    expect(confirmButton()).toBeEnabled();

    fireEvent.click(confirmButton());

    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    const [url, init] = fetchCalls(fetchMock)[0];
    expect(url.endsWith("/api/user")).toBe(true);
    expect(init.method).toBe("DELETE");
    expect(JSON.parse(String(init.body))).toEqual({});
  });

  it("API error: shows the message inline, keeps the session and does not navigate", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ errors: ["Invalid password."] }),
    });
    renderDialog(true);

    fireEvent.change(screen.getByLabelText(/contraseña actual/i), { target: { value: "wrong" } });
    fireEvent.click(confirmButton());

    expect(await screen.findByRole("alert")).toHaveTextContent("La contraseña no es correcta.");
    expect(useAuthStore.getState().isAuthenticated).toBe(true);
    expect(useAuthStore.getState().accessToken).toBe("tok");
    expect(navigateMock).not.toHaveBeenCalled();
    expect(confirmButton()).toBeEnabled();
  });

  it("expired session (401 + failed refresh): shows no delete error and navigates to /login (S8)", async () => {
    fetchMock.mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });
    renderDialog(false);

    fireEvent.click(confirmButton());

    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith("/login", { replace: true }));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });

  it("success: clears the session without calling /api/auth/logout and navigates to /login", async () => {
    renderDialog(false);

    fireEvent.click(confirmButton());

    await waitFor(() => expect(navigateMock).toHaveBeenCalledWith("/login", { replace: true }));
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
    expect(useAuthStore.getState().accessToken).toBeNull();
    const urls = fetchCalls(fetchMock).map(([u]) => u);
    expect(urls.some((u) => u.endsWith("/api/auth/logout"))).toBe(false);
  });
});
