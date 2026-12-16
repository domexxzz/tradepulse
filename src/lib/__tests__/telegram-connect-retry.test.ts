import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import net from "node:net";

/**
 * ต่อ Telegram ไม่ติด = ลูกค้าจ่ายเงินแล้วไม่ได้ลิงก์เข้ากลุ่ม
 *
 * เจอจริงบน production 10-16 ธ.ค. 69: สร้างลิงก์เชิญล้ม 29 ครั้งใน 7 วัน
 * ทุกครั้งเป็น error ตัวเดียวกัน — AggregateError [ETIMEDOUT, ENETUNREACH]
 */

vi.stubEnv("TELEGRAM_BOT_TOKEN", "test-token");
vi.stubEnv("TELEGRAM_CHAT_ID", "-100123");

const fetchMock = vi.fn();
vi.stubGlobal("fetch", fetchMock);

const { createMemberInviteLink } = await import("@/lib/telegram");

/** หน้าตาเดียวกับที่ Node โยนออกมาจริงเมื่อ IPv4 ช้าเกินเพดานและ IPv6 ใช้ไม่ได้ */
function connectFailure(code = "ETIMEDOUT", syscall?: string) {
  const cause = Object.assign(new AggregateError([], ""), { code, syscall });
  return new TypeError("fetch failed", { cause });
}

const telegramReply = (body: unknown) => ({ json: async () => body });
const linkReply = telegramReply({ ok: true, result: { invite_link: "https://t.me/+abc" } });

beforeEach(() => {
  fetchMock.mockReset();
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("สร้างลิงก์เชิญตอนเน็ตไป Telegram ไม่นิ่ง", () => {
  it("ต่อไม่ติดครั้งแรก แล้วติดครั้งที่สอง = ได้ลิงก์ในรอบเดียว ลูกค้าไม่ต้องรอ", async () => {
    fetchMock.mockRejectedValueOnce(connectFailure()).mockResolvedValueOnce(linkReply);

    const link = createMemberInviteLink("grant1");
    await vi.runAllTimersAsync();

    await expect(link).resolves.toBe("https://t.me/+abc");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("ต่อไม่ติดเลย = เลิกหลังครบ 3 ครั้งแล้วโยน error เดิมออกไป", async () => {
    fetchMock.mockRejectedValue(connectFailure());

    const link = createMemberInviteLink("grant1");
    const assertion = expect(link).rejects.toThrow("fetch failed");
    await vi.runAllTimersAsync();

    await assertion;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("ทุกครั้งที่ลองใช้เวลารวมก้อนเดียวกัน — Telegram ล่มจริงหน้าอนุมัติต้องไม่ค้าง", async () => {
    fetchMock.mockRejectedValue(connectFailure());

    const assertion = expect(createMemberInviteLink("grant1")).rejects.toThrow();
    await vi.runAllTimersAsync();
    await assertion;

    const signals = fetchMock.mock.calls.map(([, init]) => (init as RequestInit).signal);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(new Set(signals).size).toBe(1);
  });

  it("Telegram ตอบปฏิเสธมาแล้ว = ห้ามยิงซ้ำ ได้คำตอบเดิมอยู่ดี", async () => {
    fetchMock.mockResolvedValue(telegramReply({ ok: false, description: "not enough rights" }));

    await expect(createMemberInviteLink("grant1")).rejects.toThrow("not enough rights");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["หมดเวลารอคำตอบ", new DOMException("timed out", "TimeoutError")],
    ["สายหลุดกลางทาง", connectFailure("ECONNRESET")],
    ["หมดเวลาบนสายที่ต่อติดแล้ว", connectFailure("ETIMEDOUT", "read")],
  ])("%s = ห้ามยิงซ้ำ เพราะคำสั่งอาจไปถึงแล้ว", async (_name, error) => {
    fetchMock.mockRejectedValue(error);

    await expect(createMemberInviteLink("grant1")).rejects.toBe(error);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("เพดานเวลาต่อปลายทางของทั้งเซิร์ฟเวอร์", () => {
  const original = net.getDefaultAutoSelectFamilyAttemptTimeout();
  afterEach(() => {
    net.setDefaultAutoSelectFamilyAttemptTimeout(original);
    vi.stubEnv("NEXT_RUNTIME", undefined);
  });

  it("ตอนเซิร์ฟเวอร์เริ่ม ต้องขยายจาก 250 ms ให้พอสำหรับปลายทางข้ามทวีป", async () => {
    net.setDefaultAutoSelectFamilyAttemptTimeout(250);
    vi.stubEnv("NEXT_RUNTIME", "nodejs");
    const { register } = await import("@/instrumentation");

    await register();

    expect(net.getDefaultAutoSelectFamilyAttemptTimeout()).toBeGreaterThanOrEqual(2000);
  });

  it("edge runtime ไม่มี node:net — ต้องไม่แตะ", async () => {
    net.setDefaultAutoSelectFamilyAttemptTimeout(250);
    vi.stubEnv("NEXT_RUNTIME", "edge");
    const { register } = await import("@/instrumentation");

    await register();

    expect(net.getDefaultAutoSelectFamilyAttemptTimeout()).toBe(250);
  });
});
