import { describe, it, expect, vi, beforeEach } from "vitest";

/**
 * ลูกค้าที่ยังไม่เคยตั้งรหัสผ่าน ต้องขอลิงก์ตั้งรหัสผ่านได้
 *
 * ของเดิมข้ามคนที่ passwordHash เป็น null เงียบ ๆ โดยคิดถึงเฉพาะบัญชีที่ล็อกอิน
 * ด้วย Google/LINE แต่คนกลุ่มใหญ่กว่ามากคือลูกค้าที่แอดมินเปิดสิทธิ์ให้เองหลัง
 * โอนเงินนอกเว็บ — บัญชีถูกสร้างจากอีเมลที่แจ้งมา โดยไม่เคยตั้งรหัสผ่าน
 *
 * คนกลุ่มนี้ติดกับดักที่ออกไม่ได้เลย: ล็อกอินไม่ได้เพราะไม่มีรหัสให้เทียบ
 * กดลืมรหัสผ่านก็ไม่มีอีเมลออกไป แต่หน้าเว็บขึ้นว่า "เราส่งลิงก์ให้แล้ว"
 * ทั้งลูกค้าและแอดมินจึงไม่มีทางรู้ว่าพังตรงไหน
 *
 * (เจอจริง 16-17 ธ.ค. 69 — ทดสอบแล้วอีเมลส่งถึงปกติถ้าบัญชีมีรหัสผ่าน
 *  แต่ไม่มีอะไรออกไปเลยถ้าไม่มี)
 */

const findUnique = vi.fn();
const tokenCount = vi.fn();
const tokenDeleteMany = vi.fn();
const tokenCreate = vi.fn();
const sendEmail = vi.fn();

vi.mock("@/lib/prisma", () => ({
  prisma: {
    user: { findUnique: (...a: unknown[]) => findUnique(...a) },
    passwordResetToken: {
      count: (...a: unknown[]) => tokenCount(...a),
      deleteMany: (...a: unknown[]) => tokenDeleteMany(...a),
      create: (...a: unknown[]) => tokenCreate(...a),
    },
  },
}));
vi.mock("@/lib/email", () => ({
  emailEnabled: true,
  sendEmail: (...a: unknown[]) => sendEmail(...a),
}));
vi.mock("@/lib/rate-limit", () => ({
  getClientIp: vi.fn(async () => "1.2.3.4"),
  isRateLimited: vi.fn(async () => false),
  recordAttempt: vi.fn(async () => {}),
}));

const { requestPasswordReset } = await import("@/lib/actions/password");

const form = (email: string) => {
  const f = new FormData();
  f.set("email", email);
  return f;
};

beforeEach(() => {
  vi.clearAllMocks();
  tokenCount.mockResolvedValue(0);
  tokenDeleteMany.mockResolvedValue({ count: 0 });
  tokenCreate.mockResolvedValue({});
  sendEmail.mockResolvedValue({ ok: true });
});

describe("ขอลิงก์ตั้งรหัสผ่าน", () => {
  it("บัญชีที่ยังไม่เคยตั้งรหัสผ่าน ต้องได้ลิงก์ ไม่ใช่ถูกข้ามเงียบ ๆ", async () => {
    findUnique.mockResolvedValue({
      id: "u1",
      name: "ลูกค้าที่แอดมินเปิดสิทธิ์ให้",
      email: "nopass@example.com",
      passwordHash: null,
    });

    const res = await requestPasswordReset({}, form("nopass@example.com"));

    expect(res).toEqual({ ok: true });
    expect(tokenCreate).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail.mock.calls[0]![0]).toMatchObject({ to: "nopass@example.com" });
  });

  it("บอกให้ถูกว่ายังเข้าใช้งานไม่ได้จนกว่าจะตั้งรหัส — ห้ามบอกว่ารหัสเดิมยังใช้ได้", async () => {
    findUnique.mockResolvedValue({
      id: "u1", name: null, email: "nopass@example.com", passwordHash: null,
    });

    await requestPasswordReset({}, form("nopass@example.com"));

    const body = JSON.stringify(sendEmail.mock.calls[0]![0]);
    expect(body).toContain("ยังเข้าใช้งานไม่ได้จนกว่าจะตั้งรหัสผ่าน");
    expect(body).not.toContain("รหัสผ่านเดิมยังใช้ได้ตามปกติ");
  });

  it("บัญชีที่มีรหัสผ่านอยู่แล้ว ยังทำงานเหมือนเดิม", async () => {
    findUnique.mockResolvedValue({
      id: "u2", name: "ลูกค้าเดิม", email: "has@example.com", passwordHash: "$2b$10$x",
    });

    await requestPasswordReset({}, form("has@example.com"));

    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(sendEmail.mock.calls[0]![0])).toContain("รหัสผ่านเดิมยังใช้ได้ตามปกติ");
  });

  it("ไม่มีบัญชีนั้นจริง ต้องไม่ส่งอะไร และต้องไม่บอกว่าไม่มีบัญชี", async () => {
    findUnique.mockResolvedValue(null);

    const res = await requestPasswordReset({}, form("ghost@example.com"));

    expect(res).toEqual({ ok: true });
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
