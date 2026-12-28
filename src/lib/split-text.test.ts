import { describe, expect, it } from "vitest";
import { charCount, splitMessage, BALE_MAX_MESSAGE_LENGTH } from "@/lib/split-text";

const PERSIAN = "این یک متن فارسی بلند است که برای آزمایش تقسیم پیام‌ها استفاده می‌شود. ";

function repeat(base: string, times: number): string {
  return base.repeat(times).trim();
}

describe("splitMessage", () => {
  it("returns a single chunk when the text fits", () => {
    expect(splitMessage("سلام دنیا")).toEqual(["سلام دنیا"]);
  });

  it("never exceeds the 4096 limit for long Persian text", () => {
    const text = repeat(PERSIAN, 400);
    expect(charCount(text)).toBeGreaterThan(BALE_MAX_MESSAGE_LENGTH);
    const chunks = splitMessage(text);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(charCount(c)).toBeLessThanOrEqual(BALE_MAX_MESSAGE_LENGTH);
  });

  it("never exceeds the limit for long English text", () => {
    const text = repeat("The quick brown fox jumps over the lazy dog. ", 300);
    const chunks = splitMessage(text);
    for (const c of chunks) expect(charCount(c)).toBeLessThanOrEqual(BALE_MAX_MESSAGE_LENGTH);
  });

  it("loses no content when splitting (Persian)", () => {
    const text = repeat(PERSIAN, 400);
    const chunks = splitMessage(text);
    expect(chunks.join("")).toBe(text);
  });

  it("loses no content when splitting (English)", () => {
    const text = repeat("The quick brown fox jumps over the lazy dog. ", 300);
    const chunks = splitMessage(text);
    expect(chunks.join("")).toBe(text);
  });

  it("keeps paragraphs intact when possible", () => {
    const p1 = "پاراگراف اول. ".repeat(200).trim();
    const p2 = "پاراگراف دوم. ".repeat(200).trim();
    const chunks = splitMessage(`${p1}\n\n${p2}`);
    expect(chunks.length).toBe(2);
    expect(chunks[0]).toContain("پاراگراف اول");
    expect(chunks.join("")).toBe(`${p1}\n\n${p2}`);
  });

  it("hard-cuts a single unbroken token without losing characters", () => {
    const text = "a".repeat(BALE_MAX_MESSAGE_LENGTH + 500);
    const chunks = splitMessage(text);
    expect(chunks.join("")).toBe(text);
    for (const c of chunks) expect(charCount(c)).toBeLessThanOrEqual(BALE_MAX_MESSAGE_LENGTH);
  });

  it("counts code points, not UTF-16 units", () => {
    const emoji = "😀".repeat(3000);
    const chunks = splitMessage(emoji);
    expect(chunks.join("")).toBe(emoji);
    for (const c of chunks) expect(charCount(c)).toBeLessThanOrEqual(BALE_MAX_MESSAGE_LENGTH);
  });

  it("handles empty and whitespace-only input", () => {
    expect(splitMessage("")).toEqual([]);
    expect(splitMessage("   ")).toEqual([]);
  });

  it("normalises CRLF without dropping text", () => {
    const text = "سطر اول\r\n\r\nسطر دوم ".repeat(300).trim();
    const chunks = splitMessage(text);
    expect(chunks.join("")).toBe(text.replace(/\r\n/g, "\n"));
  });
});
