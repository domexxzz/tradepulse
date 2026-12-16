import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * สั่งบอทถอนสิทธิ์แล้วต้องจดเวลาที่สั่งเสมอ
 *
 * failCount จะขึ้นได้ก็ต่อเมื่อเคยสั่งบอทไปแล้ว แถวที่มี failCount สูงพร้อมกับ
 * lastDispatchedAt เป็น null จึงเป็นสภาพที่เป็นไปไม่ได้ — และมันพาไปสู่หลุม
 * ที่ withinFailBudget ไม่มีวันหยิบแถวนั้นอีกเลย (failCount เต็มเพดาน และ
 * null ไม่เคย "น้อยกว่า" เวลาใดใน Prisma)
 *
 * เจอจริง 16 ธ.ค. 69: คิวถอน 23 รายมี failCount 45-46 กับ lastDispatchedAt null
 * ทั้งหมด ต้นเหตุคือ expireSubscription ยิงคำสั่งถอนให้บอทแล้วเขียนแค่สถานะ
 * ไม่ได้จดเวลา ส่วน callback ของบอทเด้งมาบวก failCount ให้เรื่อย ๆ
 * ผลคือคนที่หมดอายุไปนานแล้วยังใช้อินดิเคเตอร์ได้ฟรีแบบไม่มีกำหนด
 */

const subFindFirst = vi.fn();
const subUpdate = vi.fn();
const grantFindMany = vi.fn();
const grantUpdateMany = vi.fn();
const userFindUnique = vi.fn();
const revokeTradingViewAccess = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: (...a: unknown[]) => userFindUnique(...a) },
    subscription: {
      findFirst: (...a: unknown[]) => subFindFirst(...a),
      update: (...a: unknown[]) => subUpdate(...a),
    },
    accessGrant: {
      findMany: (...a: unknown[]) => grantFindMany(...a),
      updateMany: (...a: unknown[]) => grantUpdateMany(...a),
      findFirst: vi.fn(async () => null),
      update: vi.fn(async () => ({})),
    },
    telegramGrant: {
      findMany: vi.fn(async () => []),
      updateMany: vi.fn(async () => ({ count: 0 })),
      findFirst: vi.fn(async () => null),
      update: vi.fn(async () => ({})),
    },
  },
}));
vi.mock("@/lib/tradingview", () => ({
  tvAutoGrantEnabled: true,
  grantTradingViewAccess: vi.fn(async () => ({ ok: true, queued: true })),
  revokeTradingViewAccess: (...a: unknown[]) => revokeTradingViewAccess(...a),
}));
vi.mock("@/lib/subscription", () => ({
  getUserSubscription: vi.fn(async () => ({ sub: null, isActive: false })),
  isSubscriptionActive: vi.fn(() => true),
  ACTIVE_STATUSES: ["ACTIVE"],
}));
vi.mock("@/lib/fulfillment", () => ({
  recordPayment: vi.fn(),
  ensureAccessGrant: vi.fn(),
  ensureTelegramGrant: vi.fn(),
  ensureDiscordRole: vi.fn(),
}));
vi.mock("@/lib/telegram", () => ({
  INVITE_DAYS: 7,
  telegramGroupManaged: false,
  currentChatId: "-100999",
  sendAdminAlert: vi.fn(),
  revokeInviteLink: vi.fn(),
  createMemberInviteLink: vi.fn(async () => "https://t.me/+x"),
  isGroupMember: vi.fn(async () => false),
  removeGroupMember: vi.fn(),
}));

const { expireSubscription } = await import("@/lib/lifecycle");

const DAY = 24 * 60 * 60 * 1000;
const expired = {
  id: "sub_1",
  userId: "u1",
  planCode: "MONTH",
  status: "ACTIVE",
  currentPeriodEnd: new Date(Date.now() - DAY),
  stripeSubscriptionId: null,
} as never;

/** ค่าที่เขียนลง accessGrant.updateMany ครั้งที่ตั้งสถานะคิวถอน */
const revokeQueueData = () => {
  const call = grantUpdateMany.mock.calls.find(
    (c) => (c[0] as { data?: { status?: string } })?.data?.status === "PENDING_REVOKE"
  );
  return (call?.[0] as { data: Record<string, unknown> } | undefined)?.data ?? {};
};

beforeEach(() => {
  vi.clearAllMocks();
  subFindFirst.mockResolvedValue(null);
  subUpdate.mockResolvedValue({});
  grantFindMany.mockResolvedValue([]);
  grantUpdateMany.mockResolvedValue({ count: 1 });
  userFindUnique.mockResolvedValue({ tradingViewUsername: "someone", telegramUserId: null });
});

describe("หมดอายุแล้วสั่งบอทถอน", () => {
  it("บอทรับงานเข้าคิว — ต้องจดเวลาที่สั่งไว้ด้วย ไม่ใช่เขียนแค่สถานะ", async () => {
    revokeTradingViewAccess.mockResolvedValue({ ok: true, queued: true });

    await expireSubscription(expired);

    const data = revokeQueueData();
    expect(data.status).toBe("PENDING_REVOKE");
    expect(data.lastDispatchedAt).toBeInstanceOf(Date);
  });

  it("บอทตอบกลับว่าไม่สำเร็จ ก็ยังต้องจด — สั่งไปแล้วคือสั่งไปแล้ว", async () => {
    revokeTradingViewAccess.mockResolvedValue({ ok: false, queued: false });

    await expireSubscription(expired);

    expect(revokeQueueData().lastDispatchedAt).toBeInstanceOf(Date);
  });

  it("ไม่มีชื่อ TradingView = ไม่ได้สั่งอะไรเลย ห้ามจดว่าสั่งแล้ว", async () => {
    userFindUnique.mockResolvedValue({ tradingViewUsername: null, telegramUserId: null });

    await expireSubscription(expired);

    expect(revokeTradingViewAccess).not.toHaveBeenCalled();
    expect(revokeQueueData().lastDispatchedAt).toBeUndefined();
  });
});
