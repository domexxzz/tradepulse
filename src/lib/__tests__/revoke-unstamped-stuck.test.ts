import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * แถวที่ "ล้มเหลวมาแล้วแต่ไม่มีเวลาที่สั่ง" ต้องกลับเข้าคิวได้ ไม่ใช่หายไปเฉย ๆ
 *
 * withinFailBudget มีสองทางรอด: failCount ยังไม่เต็มเพดาน หรือ lastDispatchedAt
 * เก่ากว่า 24 ชม. แถวที่ failCount เต็มแต่ lastDispatchedAt เป็น null จึงไม่เข้า
 * ทางไหนเลย เพราะ null ไม่เคย "น้อยกว่า" เวลาใดใน Prisma — มันไม่ใช่ "พักไว้"
 * แต่คือหลุดออกจากระบบถาวรโดยไม่มีสัญญาณอะไรบอก
 *
 * เจอจริง 16 ธ.ค. 69: คิวถอนสิทธิ์ 23 รายมี failCount 45-46 กับ lastDispatchedAt
 * null ทั้งหมด คนที่หมดอายุไปนานแล้วยังใช้อินดิเคเตอร์ได้ฟรีแบบไม่มีกำหนด
 *
 * วิธีแก้ไม่ใช่การคลายเงื่อนไข withinFailBudget (จะไปทับกติกา "ครบเพดานแล้วต้อง
 * เลิกลอง" ที่กัน cron วนกินคิวบอทอยู่) แต่คือซ่อมสภาพที่เป็นไปไม่ได้ให้กลับมา
 * เป็นสภาพปกติ แล้วปล่อยให้กติกาเดิมทำงานต่อตามเดิม
 */

const findMany = vi.fn();
const update = vi.fn();
const updateMany = vi.fn();
const count = vi.fn();
const revokeTradingViewAccess = vi.fn();
const bridgeQueueDepth = vi.fn();
const userFindMany =
  vi.fn<(args?: unknown) => Promise<{ tradingViewUsername: string | null }[]>>(async () => []);

vi.mock("@/lib/prisma", () => ({
  prisma: {
    accessGrant: {
      findMany: (...a: unknown[]) => findMany(...a),
      update: (...a: unknown[]) => update(...a),
      updateMany: (...a: unknown[]) => updateMany(...a),
      count: (...a: unknown[]) => count(...a),
    },
    telegramGrant: { findMany: vi.fn(async () => []) },
    user: { findMany: (args?: unknown) => userFindMany(args) },
  },
}));
vi.mock("@/lib/tradingview", () => ({
  tvAutoGrantEnabled: true,
  bridgeQueueDepth: (...a: unknown[]) => bridgeQueueDepth(...a),
  revokeTradingViewAccess: (...a: unknown[]) => revokeTradingViewAccess(...a),
}));
vi.mock("@/lib/telegram", () => ({ telegramGroupManaged: false }));
vi.mock("@/lib/lifecycle", () => ({
  syncTradingViewGrant: vi.fn(),
  ensureTelegramInvite: vi.fn(),
  healActiveMembersQueuedForRemoval: vi.fn(async () => ({ grants: 0, telegram: 0, members: [] })),
}));
vi.mock("@/lib/subscription", () => ({ ACTIVE_STATUSES: ["ACTIVE"] }));

const { runReconcile, MAX_FAILS } = await import("@/lib/reconcile");

const user = { tradingViewUsername: "someone" };

interface Row {
  id: string;
  failCount: number;
  lastDispatchedAt: Date | null;
}

/**
 * ตารางปลอมที่ "เคารพ where" และยอมให้ updateMany แก้ค่าจริง
 * ถ้าไม่ให้ updateMany มีผล เทสต์จะผ่านทั้งก่อนและหลังแก้
 */
function table(rows: Row[]) {
  const matches = (r: Row, cond: Record<string, unknown>): boolean => {
    if (Array.isArray(cond.AND) && !(cond.AND as Record<string, unknown>[]).every((c) => matches(r, c))) return false;
    if (Array.isArray(cond.OR) && !(cond.OR as Record<string, unknown>[]).some((c) => matches(r, c))) return false;
    if (cond.failCount !== undefined) {
      const f = cond.failCount as { lt?: number; gte?: number };
      if (f.lt !== undefined && r.failCount >= f.lt) return false;
      if (f.gte !== undefined && r.failCount < f.gte) return false;
    }
    if ("lastDispatchedAt" in cond) {
      const v = cond.lastDispatchedAt as { lt?: Date } | null;
      if (v === null) return r.lastDispatchedAt === null;
      if (v?.lt !== undefined) return r.lastDispatchedAt !== null && r.lastDispatchedAt < v.lt;
    }
    return true;
  };

  findMany.mockImplementation(async (args: Record<string, never>) => {
    const w = (args as { where?: Record<string, unknown> }).where ?? {};
    if (w.status !== "PENDING_REVOKE") return [];
    return rows.filter((r) => matches(r, w)).map((r) => ({ id: r.id, user }));
  });

  updateMany.mockImplementation(async (args: Record<string, never>) => {
    const a = args as { where?: Record<string, unknown>; data?: Record<string, unknown> };
    const w = a.where ?? {};
    const st = w.status as { in?: string[] } | string | undefined;
    const wanted = typeof st === "string" ? [st] : (st?.in ?? ["PENDING_REVOKE"]);
    if (!wanted.includes("PENDING_REVOKE")) return { count: 0 };
    const hit = rows.filter((r) => matches(r, w));
    for (const r of hit) {
      const v = a.data?.lastDispatchedAt;
      if (v instanceof Date) r.lastDispatchedAt = v;
    }
    return { count: hit.length };
  });

  return rows;
}

beforeEach(() => {
  vi.clearAllMocks();
  update.mockResolvedValue({});
  count.mockResolvedValue(0);
  bridgeQueueDepth.mockResolvedValue(370);
  revokeTradingViewAccess.mockResolvedValue({ ok: true, queued: true });
});

describe("แถวคิวถอนที่ไม่มีเวลาที่สั่ง", () => {
  it("ล้มเหลวครบเพดานแต่ไม่มีเวลาที่สั่ง = สภาพที่เป็นไปไม่ได้ ต้องถูกซ่อมและกลับมาลองใหม่", async () => {
    const rows = table([{ id: "r1", failCount: 45, lastDispatchedAt: null }]);

    const res = await runReconcile();

    expect(res.unstampedHealed).toBe(1);
    expect(rows[0].lastDispatchedAt).toBeInstanceOf(Date);
    expect(revokeTradingViewAccess).toHaveBeenCalledWith("someone");
  });

  it("ซ่อมแล้วไม่วนรัว — รอบถัดไปที่เพิ่งสั่งไปต้องไม่ถูกสั่งซ้ำ", async () => {
    table([{ id: "r1", failCount: 45, lastDispatchedAt: new Date() }]);

    const res = await runReconcile();

    expect(res.unstampedHealed).toBe(0);
    expect(revokeTradingViewAccess).not.toHaveBeenCalled();
  });

  it("ยังไม่ถึงเพดาน + ไม่เคยสั่ง = งานใหม่ตามปกติ ไม่ใช่ของพัง ห้ามนับเป็นการซ่อม", async () => {
    table([{ id: "r1", failCount: 0, lastDispatchedAt: null }]);

    const res = await runReconcile();

    expect(res.unstampedHealed).toBe(0);
    expect(revokeTradingViewAccess).toHaveBeenCalledWith("someone");
  });

  it("เพดานคือ MAX_FAILS — แถวที่ยังไม่ถึงต้องไม่ถูกแตะ", async () => {
    const rows = table([{ id: "r1", failCount: MAX_FAILS - 1, lastDispatchedAt: null }]);

    const res = await runReconcile();

    expect(res.unstampedHealed).toBe(0);
    expect(rows[0].lastDispatchedAt).toBeNull();
  });
});
