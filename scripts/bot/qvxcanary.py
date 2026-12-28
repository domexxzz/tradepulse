# -*- coding: utf-8 -*-
"""ตรวจว่าบอทยัง "มองเห็น" หน้า TradingView ครบทุกจุดที่ต้องใช้หรือยัง

ทำไมต้องมี: วันที่ 28 ธ.ค. 69 TradingView เปลี่ยน DOM พร้อมกัน 4 จุด บอทล้ม
ทุกงานเงียบ ๆ ข้ามคืน กว่าจะรู้ก็ตอนลูกค้าทักมาต่อว่า และ log บอกได้แค่
"Message:" ว่างเปล่า เพราะ WebDriverWait หมดเวลาแล้วโยน TimeoutException เปล่า ๆ

ตัวนี้เดินทางเดียวกับที่บอทเดิน แล้วบอกว่า "พังที่ขั้นไหน" เป็นชื่อขั้นตรง ๆ
ไม่ต้องรอให้ลูกค้าเป็นคนบอก และไม่ต้องมานั่งเดาว่า selector ไหนตาย

ไม่แตะสิทธิ์ของใครทั้งสิ้น — เปิดอ่านอย่างเดียว ไม่กดเพิ่ม ไม่กดบันทึก

ออก: exit 0 = ครบทุกขั้น · exit 1 = มีขั้นที่พัง (พิมพ์ FAIL <ขั้น> <รายละเอียด>)
"""
import io, os, re, sys, time

BOT = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, BOT)
try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

from selenium import webdriver
from selenium.webdriver.common.by import By
from selenium.webdriver.chrome.service import Service
from selenium.webdriver.support.ui import WebDriverWait
from webdriver_manager.chrome import ChromeDriverManager

STEPS = []


def check(name, ok, detail=""):
    STEPS.append((name, bool(ok), detail))
    print(("PASS " if ok else "FAIL ") + name + ((" :: " + detail) if detail else ""))
    return ok


def env(path):
    cfg = {}
    try:
        for line in io.open(path, encoding="utf-8-sig", errors="replace"):
            m = re.match(r'^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$', line)
            if m:
                cfg[m.group(1)] = m.group(2).strip().strip('"').strip("'")
    except OSError:
        pass
    return cfg


def main():
    cfg = env(os.path.join(BOT, ".env"))
    url = cfg.get("QVX_SCRIPT_URL", "https://th.tradingview.com/script/xJfTVlDN/")
    udd = cfg.get("CHROME_USER_DATA_DIR", r"C:\tv-bot-chrome")
    prof = cfg.get("CHROME_PROFILE_DIR", "Default")

    o = webdriver.ChromeOptions()
    for a in ("--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu", "--disable-extensions",
              "--disable-software-rasterizer", "--ignore-certificate-errors", "--headless=new",
              "--window-size=1920,1080"):
        o.add_argument(a)
    o.add_experimental_option("excludeSwitches", ["enable-logging"])
    o.add_argument(f"user-data-dir={udd}")
    o.add_argument(f"--profile-directory={prof}")

    d = webdriver.Chrome(service=Service(ChromeDriverManager().install()), options=o)
    try:
        d.get(url)
        time.sleep(9)

        cls = d.find_element(By.TAG_NAME, "html").get_attribute("class") or ""
        cookies = {c["name"] for c in d.get_cookies()}
        check("login", "is-not-authenticated" not in cls and "sessionid" in cookies,
              f"html='{cls[:60]}' cookies={len(cookies)}")

        btns = (d.find_elements(By.XPATH, "//button[contains(.,'จัดการการเข้าถึง')]")
                + d.find_elements(By.XPATH, "//button[contains(.,'Manage access')]"))
        if not check("manage-button", bool(btns)):
            return
        d.execute_script("arguments[0].click();", btns[0])

        dlg_xp = "//div[@data-qa-id='manage-access-dialog' or @data-name='manage-access-dialog']"
        try:
            WebDriverWait(d, 20).until(lambda x: len(x.find_elements(By.XPATH, dlg_xp)) > 0)
            ok_dlg = True
        except Exception:
            ok_dlg = False
        if not check("manage-dialog", ok_dlg, "data-qa-id/data-name ของกล่องอาจเปลี่ยนอีก"):
            return

        # รายชื่อโหลดทีหลังกล่อง — นับทันทีจะได้ 0 แถวแล้วแจ้งผิดว่าพัง
        try:
            WebDriverWait(d, 25).until(
                lambda x: len(x.find_elements(By.XPATH, dlg_xp + "//div[@data-username]")) > 0)
        except Exception:
            pass
        rows = d.find_elements(By.XPATH, dlg_xp + "//div[@data-username]")
        check("user-rows", len(rows) > 0, f"{len(rows)} แถว")

        tabs = d.execute_script("""
          var dlg=document.querySelector('[data-qa-id="manage-access-dialog"],[data-name="manage-access-dialog"]');
          return dlg ? dlg.querySelectorAll('[role=tab]').length : 0;
        """)
        check("tabs", (tabs or 0) >= 2, f"{tabs} แท็บ")

        box = d.find_elements(By.XPATH, dlg_xp + "//input[@role='searchbox']")
        check("searchbox", bool(box))

        if rows:
            span = None
            for s in rows[0].find_elements(By.XPATH, ".//span"):
                if re.search(r"(19|20)\d{2}", " ".join((s.text or "").split())):
                    span = s
                    break
            if check("row-date-cell", span is not None):
                d.execute_script("arguments[0].click();", span)
                time.sleep(3)
                cells = d.execute_script("""
                  var c=document.querySelector('div[class*="calendar-"]');
                  return c ? c.querySelectorAll('[data-date]').length : 0;
                """)
                check("calendar-daycells", (cells or 0) > 20,
                      f"{cells} ช่อง (ต้องเป็น div[data-date] ไม่ใช่ปุ่ม)")
                nav = d.execute_script("""
                  var c=document.querySelector('div[class*="calendar-"]');
                  if(!c) return 0;
                  var n=0, bs=c.querySelectorAll('button');
                  for(var i=0;i<bs.length;i++){
                    var a=bs[i].getAttribute('aria-label')||'';
                    if(a.indexOf('เดือนถัดไป')===0||a.indexOf('เดือนก่อนหน้า')===0) n++;
                  }
                  return n;
                """)
                check("calendar-nav", (nav or 0) >= 1, f"{nav} ปุ่มเลื่อนเดือน")
    finally:
        try:
            d.quit()
        except Exception:
            pass


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # noqa: BLE001
        check("canary-crashed", False, f"{type(e).__name__}: {str(e)[:200]}")
    bad = [n for n, ok, _ in STEPS if not ok]
    print("SUMMARY " + ("OK" if not bad else "BROKEN:" + ",".join(bad)))
    sys.exit(1 if bad else 0)
