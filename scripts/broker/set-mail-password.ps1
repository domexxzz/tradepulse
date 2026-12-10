# ใส่รหัสแอป (app password) ของ Gmail ลง mail.env บนคอมเฟิร์ส แล้วลองล็อกอินให้เลย
#
# รหัสไม่ผ่านแชท ไม่ผ่านไฟล์อื่น พิมพ์ลงช่องนี้แล้วตรงเข้า mail.env (ช่องพิมพ์ซ่อนตัวอักษร)
# รันจากเครื่องที่ SSH เข้าคอมเฟิร์สได้:
#   ssh -t oneye@100.107.33.82 "powershell -NoProfile -ExecutionPolicy Bypass -File C:\QVXMail\set-mail-password.ps1"
# หรือนั่งหน้าเครื่อง / RustDesk: คลิกขวาไฟล์นี้ > Run with PowerShell
#
# เปลี่ยนกล่องด้วย -User — เขียน IMAP_USER ใหม่แล้วขอรหัสแอปของกล่องนั้นต่อ:
#   ... -File C:\QVXMail\set-mail-password.ps1 -User notposukan09@gmail.com
# รหัสเก่าใช้กับกล่องใหม่ไม่ได้ จุดนี้จึงเขียนสองอย่างในรอบเดียว ไม่เปิดช่องให้สลับค้างครึ่งทาง
#
# ข้อความเป็นภาษาอังกฤษล้วนตั้งใจ — คอนโซลเครื่องนี้เป็น cp874 ภาษาไทยผ่าน SSH แล้วเพี้ยน

param([string]$User)

$dir = 'C:\QVXMail'
$envFile = Join-Path $dir 'mail.env'
if (-not (Test-Path $envFile)) { Write-Host "Not found: $envFile"; exit 1 }

# เห็นกล่องที่กำลังจะตั้งก่อนพิมพ์รหัส — กันใส่รหัสกล่องหนึ่งลงอีกกล่อง
if ($User) {
  if ($User -notmatch '^[^@\s]+@[^@\s]+\.[^@\s]+$') {
    Write-Host "That is not an email address: $User. Nothing was saved."
    exit 1
  }
  $keep = @(Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*IMAP_USER\s*=' })
  [IO.File]::WriteAllLines($envFile, [string[]]($keep + "IMAP_USER=$User"), (New-Object Text.UTF8Encoding $false))
}

$current = (Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -match '^\s*IMAP_USER\s*=' } | Select-Object -Last 1)
$current = ($current -replace '^\s*IMAP_USER\s*=', '').Trim()
if (-not $current) { Write-Host 'No IMAP_USER in mail.env. Pass -User <mailbox> and run again.'; exit 1 }
Write-Host "Mailbox: $current"
Write-Host ''

$secure = Read-Host -AsSecureString "Gmail app password for $current (16 letters, spaces are fine)"
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
$plain = $plain -replace '\s', ''

if ($plain -notmatch '^[A-Za-z]{16}$') {
  Write-Host 'That is not a 16-letter app password. Nothing was saved.'
  exit 1
}

$keep = @(Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*IMAP_PASSWORD\s*=' })
[IO.File]::WriteAllLines($envFile, [string[]]($keep + "IMAP_PASSWORD=$plain"), (New-Object Text.UTF8Encoding $false))
$plain = $null
Write-Host 'Saved to mail.env. Testing Gmail login (read-only, sends nothing to the website)...'
Write-Host ''

$py = (Get-Command python -ErrorAction SilentlyContinue).Source
& $py -X utf8 (Join-Path $dir 'mailbot.py') --env $envFile --interval 0 --dry-run
if ($LASTEXITCODE -ne 0) {
  # ล้างรหัสทิ้ง — ไม่งั้นตัวเฝ้าเห็นว่ามีรหัสแล้วเปิดบอท บอทล็อกอินผิดวนทุก 2 นาทีจน Gmail ล็อก
  $keep = @(Get-Content $envFile -Encoding UTF8 | Where-Object { $_ -notmatch '^\s*IMAP_PASSWORD\s*=' })
  [IO.File]::WriteAllLines($envFile, [string[]]($keep + 'IMAP_PASSWORD='), (New-Object Text.UTF8Encoding $false))
  Write-Host ''
  Write-Host 'Login test FAILED - see the line above. The password was removed again.'
  Write-Host 'Check the app password and run this script again.'
  exit 1
}

Write-Host ''
Write-Host 'Login OK. The bot starts by itself within 10 minutes and sends the mails listed above.'
Write-Host 'Tell Claude it is done.'
