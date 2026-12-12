import { beforeEach, describe, expect, it, vi } from "vitest";

const redirect = vi.fn((to: string) => {
  throw new Error(`REDIRECT:${to}`);
});
const cookieJar = { get: vi.fn() };

vi.mock("next/navigation", () => ({ redirect }));
vi.mock("next/headers", () => ({ cookies: async () => cookieJar }));
vi.mock("next/link", () => ({ default: () => null }));

beforeEach(() => {
  redirect.mockClear();
  cookieJar.get.mockReset();
});

describe("thank-you page gate", () => {
  it("sends visitors without a successful registration back to the form", async () => {
    cookieJar.get.mockReturnValue(undefined);
    const { default: ThankYou } = await import("@/app/thank-you/page");
    await expect(ThankYou()).rejects.toThrow("REDIRECT:/");
    expect(redirect).toHaveBeenCalledWith("/");
  });

  it("renders after a successful registration", async () => {
    cookieJar.get.mockReturnValue({ value: "1" });
    const { default: ThankYou } = await import("@/app/thank-you/page");
    const el = await ThankYou();
    expect(el).toBeTruthy();
    expect(redirect).not.toHaveBeenCalled();
  });
});
