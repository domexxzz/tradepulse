/**
 * ส่งข้อความเข้ากลุ่ม Telegram (forum group) แยกตาม topic ของแต่ละ timeframe
 * ค่าจาก env — ห้าม hardcode token
 */
const TOKEN = process.env.TELEGRAM_BOT_TOKEN;
const CHAT_ID = process.env.TELEGRAM_CHAT_ID;

export type Timeframe = "M5" | "M15" | "M30" | "1H";

const TOPIC_THREAD: Record<Timeframe, string | undefined> = {
  M5: process.env.TELEGRAM_TOPIC_M5,
  M15: process.env.TELEGRAM_TOPIC_M15,
  M30: process.env.TELEGRAM_TOPIC_M30,
  "1H": process.env.TELEGRAM_TOPIC_1H,
};

export const telegramEnabled = Boolean(TOKEN && CHAT_ID);

/** กลุ่มปลายทางปัจจุบัน — ใช้เทียบว่าลิงก์เก่าออกให้กลุ่มไหน */
export const currentChatId = CHAT_ID ?? null;
export const TIMEFRAMES: Timeframe[] = ["M5", "M15", "M30", "1H"];

function escapeHtml(s: string) {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export interface SignalInput {
  timeframe: Timeframe;
  side?: "BUY" | "SELL";
  symbol?: string;
  entry?: string | number;
  /** TP ชั้นแรก */
  tp?: string | number;
  /** TP ชั้นที่สอง (อินดิเคเตอร์ส่งมาเป็น tp2) */
  tp2?: string | number;
  sl?: string | number;
  note?: string;
  text?: string;
}

/** จัดรูปข้อความสัญญาณให้อ่านง่าย (HTML) */
export function formatSignal(s: SignalInput): string {
  if (s.text) return s.text;
  const icon = s.side === "SELL" ? "🔴" : s.side === "BUY" ? "🟢" : "🔔";
  const head = `${icon} <b>${escapeHtml(s.side ?? "SIGNAL")} ${escapeHtml(s.symbol ?? "XAUUSD")}</b> · ${s.timeframe}`;
  const lines = [head];
  if (s.entry !== undefined) lines.push(`Entry: <b>${escapeHtml(String(s.entry))}</b>`);
  if (s.tp !== undefined) lines.push(`${s.tp2 !== undefined ? "TP1" : "TP"}: <b>${escapeHtml(String(s.tp))}</b>`);
  if (s.tp2 !== undefined) lines.push(`TP2: <b>${escapeHtml(String(s.tp2))}</b>`);
  if (s.sl !== undefined) lines.push(`SL: <b>${escapeHtml(String(s.sl))}</b>`);
  if (s.note) lines.push(`\n${escapeHtml(s.note)}`);
  return lines.join("\n");
}

/** ส่งข้อความเข้า topic ตาม timeframe */
export async function sendToTopic(timeframe: Timeframe, text: string) {
  if (!TOKEN || !CHAT_ID) throw new Error("ยังไม่ได้ตั้งค่า TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID");
  const thread = TOPIC_THREAD[timeframe];

  const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: "POST",
    // ปลายทางค้างไม่ตอบ ต้องตัดทิ้ง ไม่งั้นฟังก์ชันค้างจนหมดเวลา
    signal: AbortSignal.timeout(10_000),
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      chat_id: CHAT_ID,
      message_thread_id: thread ? Number(thread) : undefined,
      text,
      parse_mode: "HTML",
      disable_web_page_preview: true,
    }),
  });
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram error: ${data.description ?? "unknown"}`);
  return data;
}

export interface AdminAlertResult {
  sent: boolean;
  /** เหตุผลที่ส่งไม่ได้ — ใช้ตอนดีบัก/ยิงทดสอบ */
  reason?: string;
  /**
   * ห้องถูกอัปเกรดเป็น supergroup แล้วเราย้ายตามให้ — นี่คือ id ใหม่ที่ต้องเอาไปใส่ env
   * มีค่าแปลว่าตอนนี้เสียงเตือนดังอยู่ได้ด้วยทางเลี่ยงในหน่วยความจำ ยังไม่ได้แก้จริง
   */
  movedTo?: string;
}

/**
 * แจ้งเตือนแอดมิน (ข้อความธรรมดา) — ตั้ง TELEGRAM_ADMIN_CHAT_ID
 *
 * คืนสถานะจริงเสมอ (ไม่กลืน error เงียบ ๆ): ตัวเรียกแบบ fire-and-forget
 * ไม่สนค่าที่คืนก็ได้ แต่ endpoint ทดสอบจะได้บอกได้ว่าส่งสำเร็จหรือไม่เพราะอะไร
 * เคยเจอมาแล้วว่าไม่ได้ตั้ง TELEGRAM_ADMIN_CHAT_ID แล้วเงียบไปเฉย ๆ
 * กว่าจะรู้ก็ตอนบริดจ์ล่มจริงแล้วไม่มีใครได้รับแจ้ง
 */
/**
 * ห้องที่ถูกอัปเกรดเป็น supergroup แล้ว — จำ id ใหม่ไว้ในหน่วยความจำของ process
 *
 * ไม่ได้เขียนลงฐานข้อมูลโดยตั้งใจ: นี่คือทางเลี่ยงชั่วคราวให้เสียงเตือนดังต่อได้
 * ไม่ใช่ที่เก็บค่าตั้งค่าถาวร ของจริงต้องไปแก้ env แล้ว deploy
 * (เก็บในหน่วยความจำแปลว่า instance ใหม่จะลองของเดิมก่อนแล้วย้ายตามเองอีกครั้ง
 *  ซึ่งเสียแค่ request เดียว แต่แลกกับการไม่มีค่าตั้งค่าซ่อนอยู่สองที่)
 */
let migratedAdminChat: string | null = null;

interface TelegramReply {
  ok?: boolean;
  description?: string;
  parameters?: { migrate_to_chat_id?: number };
}

/**
 * ยิงซ้ำเมื่อ "ต่อไม่ติด" — ไม่ใช่เมื่อ "Telegram ปฏิเสธ"
 *
 * วัดจริงบน production 2 พ.ย. 69: ยิง /api/cron/test-alert 14 ครั้งติดกัน
 * ได้ fetch failed 10 ครั้ง (~70%) สลับกับคำตอบจริงจาก Telegram
 * เน็ตขาออกจากเซิร์ฟเวอร์ไป api.telegram.org ไม่นิ่ง ต่อให้ปลายทางถูกแล้ว
 * แจ้งเตือนก็ยังหายไปเกินครึ่ง — ซึ่งแปลว่าเชื่อความเงียบไม่ได้อยู่ดี
 *
 * ยิงซ้ำเฉพาะความล้มเหลวระดับการเชื่อมต่อ (fetch โยน exception)
 * ส่วนคำตอบที่ Telegram ตอบมาแล้ว เช่น "ถูกเตะออกจากกลุ่ม" หรือ "chat not found"
 * ยิงซ้ำไปก็ได้คำตอบเดิม และยังเสี่ยงส่งข้อความซ้ำให้ลูกค้าโดยไม่จำเป็น
 */
const SEND_ATTEMPTS = 3;

async function postAdminMessage(chatId: string, text: string, topic?: string) {
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= SEND_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
        method: "POST",
        // ปลายทางค้างไม่ตอบ ต้องตัดทิ้ง ไม่งั้นฟังก์ชันค้างจนหมดเวลา
        signal: AbortSignal.timeout(10_000),
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          message_thread_id: topic ? Number(topic) : undefined,
          text,
          disable_web_page_preview: true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as TelegramReply;
      // ได้คำตอบจาก Telegram แล้ว — จบตรงนี้ ไม่ว่าจะ ok หรือถูกปฏิเสธ
      return { data, status: res.status };
    } catch (e) {
      lastError = e;
      if (attempt < SEND_ATTEMPTS) {
        // หน่วงสั้น ๆ แบบเพิ่มขึ้น เผื่อเป็นอาการชั่วคราวของเครือข่าย
        await new Promise((r) => setTimeout(r, attempt * 400));
      }
    }
  }

  throw lastError;
}

export async function sendAdminAlert(text: string): Promise<AdminAlertResult> {
  const adminTopic = process.env.TELEGRAM_ADMIN_TOPIC_ID;
  const configured = process.env.TELEGRAM_ADMIN_CHAT_ID;
  if (!TOKEN) return { sent: false, reason: "ยังไม่ได้ตั้ง TELEGRAM_BOT_TOKEN" };
  if (!configured) return { sent: false, reason: "ยังไม่ได้ตั้ง TELEGRAM_ADMIN_CHAT_ID (ปลายทางแจ้งเตือน)" };

  const adminChat = migratedAdminChat ?? configured;

  try {
    let { data, status } = await postAdminMessage(adminChat, text, adminTopic);

    /**
     * ห้องถูกอัปเกรดเป็น supergroup = Telegram เปลี่ยน chat id ใหม่ทั้งก้อน
     *
     * ค่าเดิมใช้ไม่ได้อีกเลย และทุกการแจ้งเตือนจะตายเงียบทันทีที่มีใครกดอัปเกรด
     * หรือตอนที่กลุ่มโตจนเกินโควตาแล้ว Telegram อัปเกรดให้เอง — ซึ่งไม่มีใครตั้งใจทำ
     * และไม่มีอะไรฟ้องเลยนอกจากข้อความนี้ที่ไม่มีใครเห็น
     *
     * เจอจริง 2 พ.ย. 69: แจ้งเตือนแอดมินทุกชนิดส่งไม่ออกมานาน — บริดจ์ล่ม สลิปใหม่
     * งานค้าง สำรองฐานข้อมูลพัง และตัวจับความล้มเหลวเป็นวงที่เพิ่งใส่เข้าไปวันเดียวกัน
     * ระบบเฝ้าระวังทั้งชุดตายไปโดยไม่มีใครรู้ เพราะตัวที่ควรบอกคือตัวที่ตาย
     *
     * Telegram บอก id ใหม่มาให้ใน parameters.migrate_to_chat_id อยู่แล้ว
     * ของเดิมอ่านแค่ description แล้วทิ้งคำตอบที่อยู่ในมือ — ยิงซ้ำด้วย id ใหม่เลย
     * เสียงเตือนต้องดังก่อน ค่อยไปแก้ env ทีหลัง
     */
    const movedTo = data.parameters?.migrate_to_chat_id;
    if (!data.ok && movedTo) {
      migratedAdminChat = String(movedTo);
      console.error(
        `sendAdminAlert: ห้องแอดมินถูกอัปเกรดเป็น supergroup แล้ว — ` +
          `ย้ายไป ${migratedAdminChat} ให้ชั่วคราว ต้องแก้ env TELEGRAM_ADMIN_CHAT_ID เป็นค่านี้`
      );
      ({ data, status } = await postAdminMessage(migratedAdminChat, text, adminTopic));
    }

    if (!data.ok) {
      const reason = data.description ?? `HTTP ${status}`;
      console.error("sendAdminAlert: telegram ปฏิเสธ:", reason);
      return { sent: false, reason };
    }
    return { sent: true, ...(movedTo ? { movedTo: String(movedTo) } : {}) };
  } catch (e) {
    const reason = e instanceof Error ? e.message : "unknown";
    console.error("sendAdminAlert: ส่งไม่สำเร็จ:", reason);
    return { sent: false, reason };
  }
}

/* ------------------------------------------------------------------ */
/* จัดการสมาชิกในกลุ่มอัตโนมัติ                                          */
/* ------------------------------------------------------------------ */

/**
 * ทำไมต้องใช้ลิงก์ส่วนตัวแทนลิงก์กลุ่มลิงก์เดียว
 *
 * ลิงก์เดียวที่ส่งให้ทุกคนถูกส่งต่อได้ไม่จำกัด — คนที่ไม่ได้จ่ายเงินก็เข้าได้
 * และเราไม่มีทางรู้ว่าใครในกลุ่มคือสมาชิกคนไหน จึงเตะออกตอนหมดอายุไม่ได้
 *
 * วิธีนี้: สร้างลิงก์ต่อสมาชิกหนึ่งใบ ตั้งให้ต้อง "ขออนุมัติ" ก่อนเข้า
 * พอมีคนกด Telegram จะยิง chat_join_request มาที่ webhook ของเรา
 * พร้อมบอกว่าใช้ลิงก์ใบไหน → เราเช็คว่าเจ้าของลิงก์ยังจ่ายเงินอยู่ไหมแล้วค่อยอนุมัติ
 * ได้ Telegram user id ติดมาด้วย ทำให้ตอนหมดอายุนำออกได้จริง
 */
export const telegramGroupManaged = Boolean(TOKEN && CHAT_ID);

/** ลิงก์เชิญมีอายุกี่วันก่อนหมดอายุไปเอง — ฝั่ง lifecycle ต้องรู้ด้วย เพื่อไม่ส่งลิงก์ที่ตายแล้วให้ลูกค้า */
export const INVITE_DAYS = 7;

/** รหัสที่แปลว่า "ยังต่อไม่ติด" — คำสั่งยังไม่ถูกส่งออกไป ยิงซ้ำได้ปลอดภัย */
const NOT_CONNECTED_CODES = new Set([
  "ETIMEDOUT",
  "ECONNREFUSED",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "EAI_AGAIN",
  "ENOTFOUND",
  "UND_ERR_CONNECT_TIMEOUT",
]);

/**
 * ต่อไม่ติดตั้งแต่แรก หรือหลุดหลังส่งไปแล้ว
 *
 * สองอย่างนี้ต้องแยกกัน: สายหลุดกลางทาง (ECONNRESET) หรือหมดเวลารอคำตอบ
 * แปลว่า Telegram อาจทำตามคำสั่งไปแล้ว ยิงซ้ำจึงเสี่ยงทำสองรอบ
 */
function neverConnected(e: unknown): boolean {
  const cause =
    e instanceof Error ? (e.cause as { code?: unknown; syscall?: unknown } | undefined) : undefined;
  // ETIMEDOUT เกิดตอนอ่าน/เขียนบนสายที่ต่อติดแล้วได้ด้วย — แบบนั้นคำสั่งอาจไปถึงแล้ว
  if (cause?.syscall === "read" || cause?.syscall === "write") return false;
  return typeof cause?.code === "string" && NOT_CONNECTED_CODES.has(cause.code);
}

/**
 * เวลารวมทุกครั้งที่ลอง ไม่ใช่ต่อครั้ง
 *
 * หน้าอนุมัติสลิปและ webhook รอคำสั่งนี้อยู่ ถ้าให้เวลาใหม่ทุกครั้งที่ยิงซ้ำ
 * วันที่ Telegram ล่มจริงแอดมินจะเจอหน้าค้างเป็นครึ่งนาทีต่อลูกค้าหนึ่งคน
 */
const CALL_BUDGET_MS = 12_000;

async function callApi<T>(
  method: string,
  body: Record<string, unknown>,
  attempt = 1,
  // ปลายทางค้างไม่ตอบ ต้องตัดทิ้ง ไม่งั้นฟังก์ชันค้างจนหมดเวลา
  signal = AbortSignal.timeout(CALL_BUDGET_MS)
): Promise<T> {
  if (!TOKEN) throw new Error("ยังไม่ได้ตั้ง TELEGRAM_BOT_TOKEN");

  let res: Response;
  try {
    res = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, {
      method: "POST",
      signal,
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
    });
  } catch (e) {
    if (attempt >= SEND_ATTEMPTS || !neverConnected(e)) throw e;
    await new Promise((r) => setTimeout(r, attempt * 400));
    return callApi<T>(method, body, attempt + 1, signal);
  }
  const data = await res.json();
  if (!data.ok) throw new Error(`Telegram ${method}: ${data.description ?? "unknown"}`);
  return data.result as T;
}

/**
 * สร้างลิงก์เชิญเฉพาะคน — ตั้งชื่อลิงก์เป็นรหัสคิว เพื่อให้ webhook รู้ว่าเป็นของใคร
 * (ชื่อลิงก์ยาวได้ 32 ตัวอักษร ซึ่งพอดีกับ cuid ที่เราใช้เป็น id)
 */
export async function createMemberInviteLink(grantId: string): Promise<string> {
  const result = await callApi<{ invite_link: string }>("createChatInviteLink", {
    chat_id: CHAT_ID,
    name: grantId.slice(0, 32),
    expire_date: Math.floor(Date.now() / 1000) + INVITE_DAYS * 24 * 60 * 60,
    // ต้องขออนุมัติก่อนเข้า เพื่อให้เราตรวจสิทธิ์ได้ทันก่อนคนเข้ากลุ่มจริง
    creates_join_request: true,
  });
  return result.invite_link;
}

/** ปิดลิงก์ไม่ให้ใช้ซ้ำ (เรียกหลังอนุมัติคนแรกแล้ว) */
export async function revokeInviteLink(inviteLink: string): Promise<void> {
  await callApi("revokeChatInviteLink", { chat_id: CHAT_ID, invite_link: inviteLink });
}

export async function approveJoinRequest(telegramUserId: string | number): Promise<void> {
  await callApi("approveChatJoinRequest", { chat_id: CHAT_ID, user_id: telegramUserId });
}

export async function declineJoinRequest(telegramUserId: string | number): Promise<void> {
  await callApi("declineChatJoinRequest", { chat_id: CHAT_ID, user_id: telegramUserId });
}

/**
 * นำสมาชิกออกจากกลุ่มเมื่อหมดอายุ
 *
 * Telegram ไม่มีคำสั่ง "เตะ" ตรง ๆ ต้อง ban แล้ว unban ทันที
 * ถ้า ban ค้างไว้ สมาชิกที่กลับมาต่ออายุจะเข้ากลุ่มไม่ได้อีกเลย
 */
export async function removeGroupMember(telegramUserId: string | number): Promise<void> {
  await callApi("banChatMember", { chat_id: CHAT_ID, user_id: telegramUserId });
  await callApi("unbanChatMember", { chat_id: CHAT_ID, user_id: telegramUserId, only_if_banned: true });
}

/** ยังอยู่ในกลุ่มไหม — ใช้ตอนต่ออายุ จะได้ไม่ส่งลิงก์เชิญให้คนที่อยู่ในกลุ่มอยู่แล้ว */
export async function isGroupMember(telegramUserId: string | number): Promise<boolean> {
  try {
    const r = await callApi<{ status: string }>("getChatMember", {
      chat_id: CHAT_ID,
      user_id: telegramUserId,
    });
    return ["creator", "administrator", "member", "restricted"].includes(r.status);
  } catch {
    // ถามไม่ได้ก็ถือว่าไม่อยู่ แล้วส่งลิงก์ให้ใหม่ — เสียหายน้อยกว่าปล่อยให้เข้ากลุ่มไม่ได้
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* ส่งข้อความ / รูป ตรงถึงสมาชิกรายคน (DM)                                */
/* ------------------------------------------------------------------ */

export interface DmResult {
  sent: boolean;
  /** เหตุผลที่ส่งไม่ได้ — เก็บไว้ให้แอดมินอ่าน ไม่ใช่ให้ลูกค้าเห็น */
  reason?: string;
  /**
   * true = ส่งไม่ได้เพราะสมาชิกยังไม่เคยเปิดแชทกับบอท ไม่ใช่ระบบพัง
   *
   * Telegram ห้ามบอททักคนก่อนเด็ดขาด สมาชิกต้องกด Start กับบอทเองอย่างน้อยครั้งเดียว
   * ข้อยกเว้นเดียวคือช่วง 5 นาทีหลังส่งคำขอเข้ากลุ่ม ซึ่งปิดไปตอน approveJoinRequest แล้ว
   * และรูปหลักฐานจากบอท TradingView มาถึงช้ากว่านั้น (Selenium ใช้ 60-120 วินาที)
   * ตัวเรียกจึงต้องแยกกรณีนี้ออก แล้วให้แอดมินส่งต่อมือแทน ไม่ใช่ retry
   */
  needsStart?: boolean;
}

/** caption ของ Telegram ยาวได้ 1024 ตัวอักษร ยาวกว่านั้นถูกปฏิเสธทั้งข้อความ */
const CAPTION_MAX = 1024;

function classifyDmError(status: number, description?: string): DmResult {
  const reason = description ?? `HTTP ${status}`;
  const needsStart =
    status === 403 ||
    /chat not found/i.test(reason) ||
    /can't initiate conversation/i.test(reason) ||
    /bot was blocked/i.test(reason);
  return { sent: false, reason, needsStart };
}

/** ข้อความธรรมดาถึงสมาชิกรายคน */
export async function sendMessageToUser(
  telegramUserId: string | number,
  text: string
): Promise<DmResult> {
  if (!TOKEN) return { sent: false, reason: "ยังไม่ได้ตั้ง TELEGRAM_BOT_TOKEN" };
  try {
    const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: String(telegramUserId),
        text,
        disable_web_page_preview: true,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!data.ok) return classifyDmError(res.status, data.description);
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : "unknown" };
  }
}

/**
 * ส่งรูปถึงสมาชิกรายคน — ใช้ส่งภาพหลักฐานสิทธิ์ TradingView
 *
 * ต้องเป็น multipart ไม่ใช่ JSON เพราะ Telegram รับไฟล์เป็น form field เท่านั้น
 * caption ส่งเป็นข้อความล้วน (ไม่ตั้ง parse_mode) จะได้ไม่ต้อง escape ชื่อผู้ใช้
 * ที่มาจากข้างนอก — พลาดทีเดียวข้อความถูกปฏิเสธทั้งใบ
 *
 * ใช้ sendPhoto เพราะขึ้นเป็นรูปในแชทเลย แลกกับที่ Telegram บีบเป็น JPEG
 * (ภาพจาก tvshot.py เรนเดอร์มาที่ scale 2 อยู่แล้ว ตัวหนังสือจึงยังอ่านออก)
 * ถ้าวันหลังอยากได้ไฟล์ต้นฉบับคมเป๊ะ เปลี่ยนไปใช้ sendDocument แทนได้
 */
export async function sendPhotoToUser(
  telegramUserId: string | number,
  photo: Uint8Array,
  caption?: string
): Promise<DmResult> {
  if (!TOKEN) return { sent: false, reason: "ยังไม่ได้ตั้ง TELEGRAM_BOT_TOKEN" };
  try {
    const form = new FormData();
    form.append("chat_id", String(telegramUserId));
    if (caption) form.append("caption", caption.slice(0, CAPTION_MAX));
    form.append(
      "photo",
      new Blob([photo as BlobPart], { type: "image/png" }),
      "tradingview-access.png"
    );

    const res = await fetch(`https://api.telegram.org/bot${TOKEN}/sendPhoto`, {
      method: "POST",
      // อัปโหลดไฟล์ช้ากว่าส่งข้อความ ให้เวลามากกว่าปกติ
      signal: AbortSignal.timeout(20_000),
      body: form,
    });
    const data = (await res.json().catch(() => ({}))) as { ok?: boolean; description?: string };
    if (!data.ok) return classifyDmError(res.status, data.description);
    return { sent: true };
  } catch (e) {
    return { sent: false, reason: e instanceof Error ? e.message : "unknown" };
  }
}

export interface GroupPermissionCheck {
  /** บอทอยู่ในกลุ่มนี้ไหม */
  inGroup: boolean;
  /** เป็นผู้ดูแลไหม */
  admin: boolean;
  /** ออกลิงก์เชิญได้ไหม — ไม่มีสิทธิ์นี้ = ลูกค้าไม่ได้ลิงก์เลย */
  canInvite: boolean;
  /** นำสมาชิกออกได้ไหม — ไม่มีสิทธิ์นี้ = คนหมดอายุไม่ถูกเตะออก */
  canRemove: boolean;
  /** ชื่อกลุ่มที่ตั้งค่าไว้จริง — เอาไว้ยืนยันด้วยตาว่าชี้ถูกห้อง */
  title?: string;
  error?: string;
}

/**
 * ตรวจว่าบอท "ทำงานในกลุ่มนี้ได้จริงไหม" ไม่ใช่แค่ "โทเคนยังใช้ได้"
 *
 * บอทอยู่ในกลุ่มได้โดยไม่มีสิทธิ์อะไรเลย ซึ่งจะเงียบจนกว่าจะมีลูกค้าไม่ได้ลิงก์
 * หรือคนหมดอายุไม่ถูกเตะออก — ตรวจล่วงหน้าได้ก็ควรตรวจ
 * เป็นการอ่านอย่างเดียว ไม่มีผลข้างเคียง
 */
export async function checkGroupPermissions(): Promise<GroupPermissionCheck> {
  const none: GroupPermissionCheck = { inGroup: false, admin: false, canInvite: false, canRemove: false };
  if (!TOKEN || !CHAT_ID) return { ...none, error: "ยังไม่ได้ตั้ง TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID" };

  try {
    const me = await callApi<{ id: number }>("getMe", {});
    const chat = await callApi<{ title?: string }>("getChat", { chat_id: CHAT_ID });
    const member = await callApi<{ status: string; can_invite_users?: boolean; can_restrict_members?: boolean }>(
      "getChatMember",
      { chat_id: CHAT_ID, user_id: me.id },
    );

    const admin = member.status === "administrator" || member.status === "creator";
    return {
      inGroup: member.status !== "left" && member.status !== "kicked",
      admin,
      // เจ้าของกลุ่มมีสิทธิ์ทุกอย่างโดยไม่ต้องระบุเป็นรายข้อ
      canInvite: member.status === "creator" || (admin && member.can_invite_users === true),
      canRemove: member.status === "creator" || (admin && member.can_restrict_members === true),
      title: chat.title,
    };
  } catch (e) {
    return { ...none, error: e instanceof Error ? e.message : "unknown" };
  }
}
