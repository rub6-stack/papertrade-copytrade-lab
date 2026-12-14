import { describe, expect, it } from "vitest";
import { backoffMs, isRateLimit, launchBlock, nextChunk, pickRpc, resumeCursor } from "../src/data/indexer.js";
import { weekScore } from "../src/sim/evolve.js";

describe("indexer schedule", () => {
  it("backs off exponentially and caps", () => {
    expect(backoffMs(0)).toBe(250);
    expect(backoffMs(1)).toBe(500);
    expect(backoffMs(3)).toBe(2000);
    expect(backoffMs(20)).toBe(30_000);
  });

  it("rotates RPCs and recognises rate limits", () => {
    const urls = ["https://a.example", "https://b.example"];
    expect(pickRpc(urls, 0)).toBe(urls[0]);
    expect(pickRpc(urls, 1)).toBe(urls[1]);
    expect(pickRpc(urls, 2)).toBe(urls[0]);
    expect(isRateLimit(new Error("429 Too Many Requests"))).toBe(true);
    expect(isRateLimit(new Error("query exceeds max block range"))).toBe(false);
  });

  it("resumes from the last indexed block and walks backward in small chunks", () => {
    expect(resumeCursor(null, 10_000)).toBe(10_000);
    expect(resumeCursor("8500", 10_000)).toBe(8500);
    expect(resumeCursor("999999", 10_000)).toBe(10_000);
    const first = nextChunk(8500, 1000, 150);
    expect(first).toEqual({ from: 8350, to: 8499 });
    const second = nextChunk(first!.from, 1000, 150);
    expect(second).toEqual({ from: 8200, to: 8349 });
    expect(nextChunk(1000, 1000, 150)).toBeNull();
  });

  it("uses the live-tick net for a 1000x kill only after 30 tick trades", () => {
    const book = { liveN: 30, liveNet: -40, equity: 1100, injected: 1000 };
    expect(weekScore(1000, book)).toBe(-40);
    expect(weekScore(1000, { ...book, liveN: 29 })).toBe(100);
    expect(weekScore(20, book)).toBe(100);
  });

  it("places the launch block about one second per block before the head", () => {
    const headMs = Date.parse("2026-12-14T12:00:00Z");
    const launch = Date.parse("2026-10-23T01:12:00Z");
    const seconds = (headMs - launch) / 1000;
    expect(launchBlock(50_000_000, headMs)).toBe(50_000_000 - seconds);
  });
});
