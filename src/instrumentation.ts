/**
 * รันครั้งเดียวตอนเซิร์ฟเวอร์เริ่ม ก่อนรับคำขอแรก
 *
 * ขยายเวลาที่ Node ให้แต่ละที่อยู่ปลายทางตอนเปิดการเชื่อมต่อ
 *
 * ค่าเริ่มต้นคือ 250 ms ซึ่งสั้นกว่าเวลาเดินทางจริงจากสิงคโปร์ไป api.telegram.org
 * ในหลายช่วง พอ IPv4 ตอบไม่ทัน Node จะตัดทิ้งแล้วไปลอง IPv6 ที่ Render ไม่มีให้ใช้
 * ผลคือ "fetch failed" (AggregateError [ETIMEDOUT, ENETUNREACH]) ทั้งที่ปลายทางปกติดี
 *
 * เจอจริง 10-16 ธ.ค. 69: สร้างลิงก์เชิญ Telegram ล้ม 29 ครั้งใน 7 วัน
 * ลูกค้าที่เพิ่งจ่ายเงินไม่ได้ลิงก์เข้ากลุ่ม และคนหมดอายุไม่ถูกนำออก
 *
 * ตั้งที่ระดับเซิร์ฟเวอร์ เพราะมีผลกับทุกการเชื่อมต่อขาออก ไม่ใช่แค่ Telegram
 */
const CONNECT_ATTEMPT_TIMEOUT_MS = 3_000;

export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const net = await import("node:net");
    net.setDefaultAutoSelectFamilyAttemptTimeout(CONNECT_ATTEMPT_TIMEOUT_MS);
  }
}
