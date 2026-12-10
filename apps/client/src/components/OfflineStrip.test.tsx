import { describe, it, expect, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import { OfflineStrip } from "./OfflineStrip";
import { useConnectivityStore } from "../stores/useConnectivityStore";
import { useAuthStore } from "../stores/useAuthStore";

beforeEach(() => {
  useAuthStore.setState({ isAuthenticated: true });
  useConnectivityStore.setState({ isOffline: true });
});

describe("OfflineStrip", () => {
  it("shows the offline status while offline and signed in", () => {
    render(<OfflineStrip />);
    const strip = screen.getByRole("status");
    expect(strip).toBe(screen.getByTestId("offline-strip"));
    expect(strip).toHaveTextContent("Sin conexión · los cambios se guardan aquí");
  });

  it("renders nothing while online", () => {
    useConnectivityStore.setState({ isOffline: false });
    render(<OfflineStrip />);
    expect(screen.queryByTestId("offline-strip")).not.toBeInTheDocument();
  });

  it("renders nothing while signed out, even when offline", () => {
    useAuthStore.setState({ isAuthenticated: false });
    render(<OfflineStrip />);
    expect(screen.queryByTestId("offline-strip")).not.toBeInTheDocument();
  });
});
