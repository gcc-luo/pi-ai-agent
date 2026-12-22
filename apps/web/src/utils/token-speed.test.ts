import { describe, expect, it } from "vitest";
import {
  calculateTokensPerSecond,
  estimateStreamTokens,
  formatTokenSpeed,
} from "./token-speed.js";

describe("token-speed", () => {
  it("estimates tokens for empty, English, Chinese and mixed text", () => {
    expect(estimateStreamTokens("")).toBe(0);
    expect(estimateStreamTokens("   \n  ")).toBe(0);
    expect(estimateStreamTokens("a")).toBe(1);
    expect(estimateStreamTokens("hello world this is a test")).toBe(7);
    expect(estimateStreamTokens("你好世界这是一个测试")).toBe(7);
    expect(estimateStreamTokens("Hello 世界")).toBe(3);
  });

  it("calculates tokens per second with a 250ms floor and null guards", () => {
    expect(calculateTokensPerSecond(0, 1000)).toBeNull();
    expect(calculateTokensPerSecond(10, 0)).toBeNull();
    expect(calculateTokensPerSecond(10, -500)).toBeNull();
    expect(calculateTokensPerSecond(25, 100)).toBe(100);
    expect(calculateTokensPerSecond(200, 2000)).toBe(100);
  });

  it("formats token speed cleanly for normal and high rates", () => {
    expect(formatTokenSpeed(null)).toBe("");
    expect(formatTokenSpeed(undefined)).toBe("");
    expect(formatTokenSpeed(0)).toBe("");
    expect(formatTokenSpeed(100)).toBe("100 token/s");
    expect(formatTokenSpeed(1250)).toBe("1.3k token/s");
  });
});
