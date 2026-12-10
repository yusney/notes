import { describe, it, expect } from "vitest";
import { relativeDate } from "./relativeDate";

const now = new Date(2026, 11, 10, 15, 0, 0); // Thu 10 Dec 2026, 15:00

describe("relativeDate", () => {
  it("names recent times", () => {
    expect(relativeDate(new Date(2026, 11, 10, 14, 59, 30).toISOString(), now)).toBe("Ahora");
    expect(relativeDate(new Date(2026, 11, 10, 14, 48).toISOString(), now)).toBe("Hace 12 min");
    expect(relativeDate(new Date(2026, 11, 10, 11, 30).toISOString(), now)).toBe("Hace 3 h");
  });

  it("says Ayer for yesterday and the weekday within the week", () => {
    expect(relativeDate(new Date(2026, 11, 9, 23, 0).toISOString(), now)).toBe("Ayer");
    expect(relativeDate(new Date(2026, 11, 7, 9, 0).toISOString(), now)).toBe("lunes");
  });

  it("falls back to day and month, with the year only when it differs", () => {
    expect(relativeDate(new Date(2026, 10, 28).toISOString(), now)).toBe("28 nov");
    expect(relativeDate(new Date(2025, 10, 28).toISOString(), now)).toBe("28 nov 2025");
  });

  it("returns an empty string for missing or invalid dates", () => {
    expect(relativeDate(null, now)).toBe("");
    expect(relativeDate("nope", now)).toBe("");
  });
});
