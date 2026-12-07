import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { AccessTokensSection } from "./AccessTokensSection";

vi.mock("../../api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../api/client")>();
  return { ...actual, getApiBaseUrl: () => "https://notes-api.example.com" };
});

interface Token {
  id: string;
  name: string;
  canWrite: boolean;
  createdAt: string;
  lastUsedAt: string | null;
}

let tokens: Token[];
let fetchMock: ReturnType<typeof vi.fn>;

function json(status: number, body: unknown) {
  return Promise.resolve({ ok: status < 400, status, json: async () => body });
}

function calls() {
  return fetchMock.mock.calls as [string, RequestInit | undefined][];
}

beforeEach(() => {
  tokens = [
    { id: "t1", name: "Portátil", canWrite: false, createdAt: "2026-12-01T10:00:00Z", lastUsedAt: null },
  ];
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (url.endsWith("/api/access-tokens") && method === "GET") return json(200, tokens);
    if (url.endsWith("/api/access-tokens") && method === "POST") {
      const body = JSON.parse(String(init!.body)) as { name: string; canWrite: boolean };
      const created = { id: "t2", name: body.name, canWrite: body.canWrite, createdAt: "2026-12-07T10:00:00Z" };
      tokens = [{ ...created, lastUsedAt: null }, ...tokens];
      return json(201, { ...created, token: "ntk_secret123" });
    }
    if (url.endsWith("/api/access-tokens/t1") && method === "DELETE") {
      tokens = tokens.filter((t) => t.id !== "t1");
      return json(204, null);
    }
    return json(404, {});
  });
  global.fetch = fetchMock as unknown as typeof fetch;
});

describe("AccessTokensSection", () => {
  it("lists the tokens with their permission and last use", async () => {
    render(<AccessTokensSection />);

    const row = await screen.findByRole("listitem");
    expect(within(row).getByText("Portátil")).toBeInTheDocument();
    expect(within(row).getByText(/solo lectura/i)).toBeInTheDocument();
    expect(within(row).getByText(/nunca usado/i)).toBeInTheDocument();
  });

  it("shows the server URL to connect to", async () => {
    render(<AccessTokensSection />);
    expect(await screen.findByText("https://notes-api.example.com/mcp")).toBeInTheDocument();
  });

  it("creates a token, shows it once with the setup command, and adds it to the list", async () => {
    render(<AccessTokensSection />);
    await screen.findByText("Portátil");

    fireEvent.change(screen.getByLabelText(/nombre/i), { target: { value: "Claude Code" } });
    fireEvent.click(screen.getByLabelText(/permitir crear notas/i));
    fireEvent.click(screen.getByRole("button", { name: /crear token/i }));

    expect(await screen.findByText("ntk_secret123")).toBeInTheDocument();
    expect(screen.getByText(/no se vuelve a mostrar/i)).toBeInTheDocument();
    expect(
      screen.getByText(
        'claude mcp add --transport http notes https://notes-api.example.com/mcp --header "Authorization: Bearer ntk_secret123"',
      ),
    ).toBeInTheDocument();

    const post = calls().find(([, init]) => init?.method === "POST")!;
    expect(JSON.parse(String(post[1]!.body))).toEqual({ name: "Claude Code", canWrite: true });
    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(2));
    expect(screen.getByText(/lectura y escritura/i)).toBeInTheDocument();
  });

  it("hides the plain token when the user closes it", async () => {
    render(<AccessTokensSection />);
    await screen.findByText("Portátil");
    fireEvent.change(screen.getByLabelText(/nombre/i), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /crear token/i }));
    await screen.findByText("ntk_secret123");

    fireEvent.click(screen.getByRole("button", { name: /ya lo copié/i }));

    expect(screen.queryByText("ntk_secret123")).not.toBeInTheDocument();
  });

  it("does not create a token without a name", async () => {
    render(<AccessTokensSection />);
    await screen.findByText("Portátil");

    expect(screen.getByRole("button", { name: /crear token/i })).toBeDisabled();
  });

  it("revokes a token after confirming", async () => {
    render(<AccessTokensSection />);
    const row = await screen.findByRole("listitem");

    fireEvent.click(within(row).getByRole("button", { name: /revocar/i }));
    expect(calls().some(([, init]) => init?.method === "DELETE")).toBe(false);
    fireEvent.click(within(row).getByRole("button", { name: /confirmar/i }));

    await waitFor(() => expect(screen.queryByText("Portátil")).not.toBeInTheDocument());
    expect(calls().some(([url, init]) => url.endsWith("/api/access-tokens/t1") && init?.method === "DELETE")).toBe(true);
  });

  it("shows the server error when creating fails", async () => {
    fetchMock.mockImplementation((_url: string, init?: RequestInit) =>
      (init?.method ?? "GET") === "POST"
        ? json(400, { errors: ["You can have at most 20 access tokens. Revoke one first."] })
        : json(200, tokens),
    );
    render(<AccessTokensSection />);
    await screen.findByText("Portátil");
    fireEvent.change(screen.getByLabelText(/nombre/i), { target: { value: "x" } });
    fireEvent.click(screen.getByRole("button", { name: /crear token/i }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/no se pudo crear el token/i);
  });
});
