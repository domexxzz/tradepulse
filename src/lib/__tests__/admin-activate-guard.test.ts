import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * ปุ่ม "เปิด/ต่ออายุ" กดซ้ำแล้วต้องไม่ทบอายุซ้ำ และต้องเลือกที่มาของสิทธิ์เสมอ
 *
 * ของเดิม providerRef ใส่ Date.now() ไว้ ทุกคลิกจึงเป็น "การจ่ายเงินครั้งใหม่"
 * คนละใบ แล้วทบเดือนให้ทุกครั้ง ไม่มีอะไรกันเลย
 *
 * เจอจริง 17 ธ.ค. 69: กดไปสิบกว่าครั้งเพราะหน้าเว็บไม่ตอบสนองทันที
 * ลูกค้าได้สิทธิ์ยาวถึง 17 ต.ค. 2570 แทนที่จะเป็นหนึ่งเดือน
 *
 * และหน้าเว็บตั้งค่าเริ่มต้นช่องทางเป็น "LINE OA" ซึ่งนับเป็นรายได้
 * ลูกค้าเติมพอร์ตที่แอดมินลืมเปลี่ยนช่อง จึงถูกบันทึกเป็นยอดขายเต็มราคาป้าย
 * ทั้งที่ไม่มีเงินเข้าจริงสักบาท
 */

const paymentFindFirst = vi.fn();
const activateMembership = vi.fn();

vi.mock("@/lib/admin", () => ({ requireAdmin: vi.fn(async () => ({})) }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/prisma", () => ({
  prisma: {
    payment: { findFirst: (...a: unknown[]) => paymentFindFirst(...a) },
    user: { findUnique: vi.fn(async () => null) },
    accessGrant: { findMany: vi.fn(async () => []), updateMany: vi.fn(), update: vi.fn() },
    telegramGrant: { findMany: vi.fn(async () => []), updateMany: vi.fn(), update: vi.fn() },
    subscription: { findFirst: vi.fn(async () => null), update: vi.fn() },
  },
}));
vi.mock("@/lib/lifecycle", () => ({
  activateMembership: (...a: unknown[]) => activateMembership(...a),
  expireSubscriptionById: vi.fn(),
  syncTradingViewGrant: vi.fn(),
  ensureTelegramInvite: vi.fn(),
}));
vi.mock("@/lib/telegram", () => ({
  telegramGroupManaged: false,
  sendAdminAlert: vi.fn(),
  removeGroupMember: vi.fn(),
  revokeInviteLink: vi.fn(),
}));
vi.mock("@/lib/tradingview", () => ({ revokeTradingViewAccess: vi.fn() }));

const { adminActivateMembership } = await import("@/lib/actions/admin");

const form = (channel: string, plan = "MONTH") => {
  const f = new FormData();
  f.set("userId", "u1");
  f.set("planCode", plan);
  if (channel) f.set("channel", channel);
  return f;
};

beforeEach(() => {
  vi.clearAllMocks();
  paymentFindFirst.mockResolvedValue(null);
  activateMembership.mockResolvedValue({});
});

describe("แอดมินกดเปิด/ต่ออายุ", () => {
  it("กดครั้งแรก ต้องเปิดให้", async () => {
    await adminActivateMembership(form("line"));
    expect(activateMembership).toHaveBeenCalledTimes(1);
  });

  it("กดซ้ำทันที ต้องไม่ทบอายุให้อีกรอบ", async () => {
    paymentFindFirst.mockResolvedValue({ id: "pay_1" }); // มีรายการเพิ่งเปิดไปเมื่อกี้
    await adminActivateMembership(form("line"));
    expect(activateMembership).not.toHaveBeenCalled();
  });

  it("ไม่เลือกที่มาของสิทธิ์ ต้องไม่เปิดให้ ไม่ใช่เดาเป็น LINE OA", async () => {
    await adminActivateMembership(form(""));
    expect(activateMembership).not.toHaveBeenCalled();
  });

  it("ช่องทางที่ระบบไม่รู้จัก ต้องไม่เปิดให้", async () => {
    await adminActivateMembership(form("ช่องทางที่ไม่มีจริง"));
    expect(activateMembership).not.toHaveBeenCalled();
  });

  it("เติมพอร์ต (wisdom) ต้องเปิดได้ และยอดต้องเป็น 0 ไม่ใช่ราคาป้าย", async () => {
    await adminActivateMembership(form("wisdom"));
    expect(activateMembership).toHaveBeenCalledTimes(1);
    expect(activateMembership.mock.calls[0]![0]).toMatchObject({ amountTHB: 0, provider: "wisdom" });
  });
});
