"use server";
import { z } from "zod";
import { createHash, randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { prisma } from "@/lib/prisma";
import { site } from "@/config/site";
import { sendEmail, emailEnabled } from "@/lib/email";
import { passwordResetEmail } from "@/lib/email-templates";
import { getClientIp, isRateLimited, recordAttempt } from "@/lib/rate-limit";

/** อายุลิงก์รีเซ็ตรหัสผ่าน */
const TOKEN_MINUTES = 60;

/** ขอลิงก์ได้กี่ครั้งต่อชั่วโมง (กันคนสแปมอีเมลใส่คนอื่น) — ต่อบัญชี */
const MAX_REQUESTS_PER_HOUR = 3;

/**
 * ต่อ IP ต่อชั่วโมง — เดิมจำกัดแค่ต่อบัญชี ซึ่งกันคนยิงอีเมลเดิมซ้ำได้
 * แต่ไม่กันคนยิงอีเมลคนละใบไปเรื่อย ๆ จนโควตาส่งเมลของเราหมดและโดนมองเป็นสแปม
 */
const RESET_MAX_PER_IP = 10;
const RESET_WINDOW_MS = 60 * 60 * 1000;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

export type ForgotState = { ok?: boolean; error?: string };
export type ResetState = { ok?: boolean; error?: string };

const emailSchema = z.string().trim().toLowerCase().email("รูปแบบอีเมลไม่ถูกต้อง");

const passwordSchema = z
  .string()
  .min(8, "รหัสผ่านอย่างน้อย 8 ตัวอักษร")
  .max(200, "รหัสผ่านยาวเกินไป");

/**
 * ขอลิงก์ตั้งรหัสผ่านใหม่
 *
 * ตอบ "ส่งแล้ว" เสมอไม่ว่าอีเมลนั้นจะมีบัญชีหรือไม่ — ถ้าตอบต่างกัน
 * หน้านี้จะกลายเป็นเครื่องมือให้คนไล่เช็คว่าอีเมลไหนเป็นสมาชิกของเรา
 */
export async function requestPasswordReset(
  _prev: ForgotState,
  formData: FormData
): Promise<ForgotState> {
  const parsed = emailSchema.safeParse(formData.get("email"));
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "อีเมลไม่ถูกต้อง" };

  if (!emailEnabled) {
    return { error: "ระบบส่งอีเมลยังไม่เปิดใช้งาน กรุณาติดต่อทีมงานเพื่อรีเซ็ตรหัสผ่าน" };
  }

  // จำกัดต่อ IP ก่อน — ตอบ ok เหมือนกรณีปกติ ไม่บอกว่าโดนจำกัด
  // (หน้านี้ตอบ ok เสมออยู่แล้วเพื่อไม่ให้เดาได้ว่าอีเมลไหนมีบัญชี)
  const ipKey = `reset:ip:${await getClientIp()}`;
  if (await isRateLimited(ipKey, RESET_MAX_PER_IP, RESET_WINDOW_MS)) {
    return { ok: true };
  }
  await recordAttempt(ipKey, RESET_WINDOW_MS);

  const user = await prisma.user.findUnique({
    where: { email: parsed.data },
    select: { id: true, name: true, email: true, passwordHash: true },
  });

  /**
   * ไม่มีบัญชี = จบเงียบ ๆ (หน้านี้ตอบ ok เสมอ ไม่บอกว่าอีเมลไหนเป็นสมาชิก)
   *
   * แต่ "ยังไม่มีรหัสผ่าน" ต้องส่งลิงก์ให้ ไม่ใช่ข้าม
   *
   * ของเดิมข้ามคนที่ passwordHash เป็น null โดยคิดถึงเฉพาะบัญชีที่ล็อกอิน
   * ด้วย Google/LINE แต่คนกลุ่มใหญ่กว่านั้นมากคือ **ลูกค้าที่แอดมินเปิดสิทธิ์ให้เอง
   * หลังโอนเงินนอกเว็บ** — บัญชีถูกสร้างจากอีเมลที่ลูกค้าแจ้ง โดยไม่เคยตั้งรหัสผ่าน
   *
   * คนกลุ่มนี้จึงติดกับดักที่ออกจากไม่ได้เลย:
   *   · ล็อกอินไม่ได้ เพราะไม่มีรหัสผ่านให้เทียบ (authorize คืน null เสมอ)
   *   · กดลืมรหัสผ่านก็ไม่ได้ เพราะถูกข้ามตรงนี้ ไม่มีอีเมลออกไปสักฉบับ
   *   · หน้าเว็บยังขึ้นว่า "เราส่งลิงก์ให้แล้ว" ทั้งที่ไม่ได้ส่ง
   * แอดมินก็ไม่รู้ เพราะไม่มี error ให้เห็น — เงียบสนิททั้งสองฝั่ง
   *
   * (เจอจริง 16-17 ธ.ค. 69 ลูกค้าแจ้งว่า "ใส่รหัสถูกแล้วแต่เข้าไม่ได้" และ
   *  "รีเซ็ตรหัสผ่านแล้วก็ยังเข้าไม่ได้" — ทดสอบแล้วอีเมลไปถึงปกติถ้าบัญชีมีรหัสผ่าน
   *  แต่ไม่มีอะไรออกไปเลยถ้าไม่มี)
   *
   * ลิงก์นี้ "ตั้งรหัสผ่านใหม่" ใช้ได้ทั้งคนที่มีรหัสอยู่แล้วและคนที่ยังไม่เคยมี
   * resetPassword เขียน passwordHash ลงไปตรง ๆ อยู่แล้ว ไม่ต้องแก้อะไรเพิ่ม
   */
  if (!user?.email) return { ok: true };

  const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
  const recent = await prisma.passwordResetToken.count({
    where: { userId: user.id, createdAt: { gte: hourAgo } },
  });
  if (recent >= MAX_REQUESTS_PER_HOUR) return { ok: true };

  // ตั๋วเก่าที่ยังไม่ถูกใช้ให้หมดสิทธิ์ทันที — เหลือลิงก์ที่ใช้ได้ครั้งละใบเดียว
  await prisma.passwordResetToken.deleteMany({ where: { userId: user.id, usedAt: null } });

  const token = randomBytes(32).toString("base64url");
  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + TOKEN_MINUTES * 60 * 1000),
    },
  });

  const mail = passwordResetEmail({
    name: user.name,
    url: `${site.url}/reset-password?token=${token}`,
    minutes: TOKEN_MINUTES,
    // คนที่ยังไม่เคยตั้งรหัสผ่านจะอ่านว่า "รหัสผ่านเดิมยังใช้ได้" แล้วงง
    hadPassword: Boolean(user.passwordHash),
  });
  await sendEmail({ to: user.email, ...mail });

  return { ok: true };
}

/** ตั้งรหัสผ่านใหม่จากลิงก์ในอีเมล */
export async function resetPassword(_prev: ResetState, formData: FormData): Promise<ResetState> {
  const token = String(formData.get("token") ?? "");
  const password = String(formData.get("password") ?? "");
  const confirm = String(formData.get("confirm") ?? "");

  if (!token) return { error: "ลิงก์ไม่ถูกต้อง กรุณาขอลิงก์ใหม่" };

  const parsed = passwordSchema.safeParse(password);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "รหัสผ่านไม่ถูกต้อง" };
  if (password !== confirm) return { error: "รหัสผ่านทั้งสองช่องไม่ตรงกัน" };

  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hashToken(token) },
  });

  if (!record || record.usedAt || record.expiresAt < new Date()) {
    return { error: "ลิงก์หมดอายุหรือถูกใช้ไปแล้ว กรุณาขอลิงก์ใหม่อีกครั้ง" };
  }

  const passwordHash = await bcrypt.hash(password, 10);

  await prisma.$transaction([
    prisma.user.update({ where: { id: record.userId }, data: { passwordHash } }),
    prisma.passwordResetToken.update({ where: { id: record.id }, data: { usedAt: new Date() } }),
    // ล้างตั๋วที่เหลือของผู้ใช้คนนี้ กันลิงก์เก่าถูกนำมาใช้ภายหลัง
    prisma.passwordResetToken.deleteMany({ where: { userId: record.userId, usedAt: null } }),
  ]);

  return { ok: true };
}
