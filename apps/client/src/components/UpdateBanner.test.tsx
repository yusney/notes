import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { UpdateBanner } from "./UpdateBanner";

const update = { version: "0.4.0", url: "https://github.com/yusney/notes/releases/tag/v0.4.0" };

describe("UpdateBanner", () => {
  it("suggests the new version and opens its download page", async () => {
    const check = vi.fn().mockResolvedValue(update);
    render(<UpdateBanner check={check} />);

    expect(await screen.findByText("Hay una versión nueva de Notes: 0.4.0")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Actualizar" }));

    expect(openUrl).toHaveBeenCalledWith(update.url);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("can be dismissed", async () => {
    render(<UpdateBanner check={vi.fn().mockResolvedValue(update)} />);
    await userEvent.click(await screen.findByRole("button", { name: "Ahora no" }));
    expect(screen.queryByText(/Hay una versión nueva/)).not.toBeInTheDocument();
  });

  it("shows nothing when there is no update", async () => {
    const check = vi.fn().mockResolvedValue(null);
    render(<UpdateBanner check={check} />);
    await vi.waitFor(() => expect(check).toHaveBeenCalled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
  });
});
