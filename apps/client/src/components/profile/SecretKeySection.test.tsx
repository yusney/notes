import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../api/client", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../api/client")>()),
  apiClient: { get: vi.fn(), post: vi.fn(), put: vi.fn() },
}));

vi.mock("../../lib/secretCrypto", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/secretCrypto")>();
  return {
    ...actual,
    createSecretKeyMaterial: (password: string) => actual.createSecretKeyMaterial(password, { iterations: 1000 }),
  };
});

import { apiClient } from "../../api/client";
import { createSecretKeyMaterial, unlockWithPassword } from "../../lib/secretCrypto";
import { useSecretKeyStore } from "../../stores/useSecretKeyStore";
import { SecretKeySection } from "./SecretKeySection";

const post = vi.mocked(apiClient.post);
const put = vi.mocked(apiClient.put);

function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  post.mockImplementation(async (_url, body) => body as never);
  put.mockImplementation(async (_url, body) => ({ ...useSecretKeyStore.getState().payload, ...(body as object) }) as never);
});

afterEach(() => {
  useSecretKeyStore.getState().reset();
  vi.clearAllMocks();
});

describe("SecretKeySection", () => {
  it("creates the secret password and shows the recovery code once", async () => {
    useSecretKeyStore.setState({ status: "none" });
    render(<SecretKeySection />);

    fill("Nueva contraseña", "long enough");
    fill("Repetir contraseña", "long enough");
    fireEvent.click(screen.getByRole("button", { name: "Crear contraseña" }));

    expect(await screen.findByText(/Este es tu código de recuperación/)).toBeTruthy();
    expect(screen.getByText(/^[0-9A-Z]{4}(-[0-9A-Z]{4}){5}$/)).toBeTruthy();
    expect(useSecretKeyStore.getState().status).toBe("unlocked");
    const sent = post.mock.calls[0][1] as Record<string, unknown>;
    expect(JSON.stringify(sent)).not.toContain("long enough");

    fireEvent.click(screen.getByRole("button", { name: "Ya lo guardé" }));
    expect(screen.queryByText(/Este es tu código de recuperación/)).toBeNull();
  });

  it("refuses a short or mismatched password without calling the server", () => {
    useSecretKeyStore.setState({ status: "none" });
    render(<SecretKeySection />);

    fill("Nueva contraseña", "short");
    fill("Repetir contraseña", "short");
    fireEvent.click(screen.getByRole("button", { name: "Crear contraseña" }));
    expect(screen.getByRole("alert").textContent).toBe("La contraseña necesita al menos 8 caracteres.");

    fill("Nueva contraseña", "long enough");
    fill("Repetir contraseña", "long enougg");
    fireEvent.click(screen.getByRole("button", { name: "Crear contraseña" }));
    expect(screen.getByRole("alert").textContent).toBe("Las contraseñas no coinciden.");
    expect(post).not.toHaveBeenCalled();
  });

  it("changes the password with the current one and locks on demand", async () => {
    const { masterKey, payload } = await createSecretKeyMaterial("old password", { iterations: 1000 });
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    render(<SecretKeySection />);

    fireEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }));
    fill("Contraseña actual", "old password");
    fill("Nueva contraseña", "new password");
    fill("Repetir contraseña", "new password");
    fireEvent.click(screen.getByRole("button", { name: "Cambiar" }));

    expect(await screen.findByText("Contraseña cambiada.")).toBeTruthy();
    const newPayload = useSecretKeyStore.getState().payload!;
    await expect(unlockWithPassword(newPayload, "new password")).resolves.toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Bloquear ahora" }));
    expect(useSecretKeyStore.getState().status).toBe("locked");
  });

  it("says so when the current password is wrong", async () => {
    const { masterKey, payload } = await createSecretKeyMaterial("old password", { iterations: 1000 });
    useSecretKeyStore.setState({ status: "unlocked", payload, masterKey });
    vi.mocked(apiClient.get).mockResolvedValue(payload as never);
    render(<SecretKeySection />);

    fireEvent.click(screen.getByRole("button", { name: "Cambiar contraseña" }));
    fill("Contraseña actual", "not it at all");
    fill("Nueva contraseña", "new password");
    fill("Repetir contraseña", "new password");
    fireEvent.click(screen.getByRole("button", { name: "Cambiar" }));

    expect((await screen.findByRole("alert")).textContent).toBe("La contraseña actual es incorrecta.");
    expect(put).not.toHaveBeenCalled();
  });

  it("sets a new password with the recovery code", async () => {
    const { payload, recoveryCode } = await createSecretKeyMaterial("forgotten", { iterations: 1000 });
    useSecretKeyStore.setState({ status: "locked", payload });
    render(<SecretKeySection />);

    fireEvent.click(screen.getByRole("button", { name: "Olvidé la contraseña" }));
    fill("Código de recuperación", recoveryCode.toLowerCase());
    fill("Nueva contraseña", "brand new one");
    fill("Repetir contraseña", "brand new one");
    fireEvent.click(screen.getByRole("button", { name: "Recuperar" }));

    expect(await screen.findByText(/ya podés usar tu nueva contraseña/)).toBeTruthy();
    expect(useSecretKeyStore.getState().status).toBe("unlocked");
    await expect(unlockWithPassword(useSecretKeyStore.getState().payload!, "brand new one")).resolves.toBeTruthy();
  });
});
