"use client";
import { useFormStatus } from "react-dom";

/**
 * ปุ่ม "เปิด/ต่ออายุ" ที่กดซ้ำไม่ได้ระหว่างกำลังทำงาน
 *
 * ปุ่มเดิมเป็น <button> เปล่า ๆ ในฟอร์มของ server action กดกี่ครั้งก็ส่งเท่านั้นครั้ง
 * และแต่ละครั้งทบอายุให้หนึ่งรอบ — หน้าเว็บไม่มีอะไรบอกว่ากำลังทำงานอยู่ด้วย
 * คนจึงกดซ้ำเพราะคิดว่าไม่ติด
 *
 * (เจอจริง 17 ธ.ค. 69 — กดไปสิบกว่าครั้ง ลูกค้าได้สิทธิ์ยาวข้ามปี)
 *
 * ฝั่งเซิร์ฟเวอร์มีด่านกันซ้ำอีกชั้นอยู่แล้ว อันนี้มีไว้ให้คนเห็นว่ามันรับคำสั่งไปแล้ว
 */
export function ActivateButton() {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-busy={pending}
      className="rounded-full bg-up/15 px-3 py-1.5 text-xs font-medium text-up hover:bg-up/25 disabled:cursor-not-allowed disabled:opacity-50"
    >
      {pending ? "กำลังเปิด…" : "เปิด/ต่ออายุ"}
    </button>
  );
}
