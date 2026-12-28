<#
ตรวจและซ่อมเครื่องบอทเอง — รันทุก 5 นาทีจาก scheduled task QVXSelfHeal

ทำไมต้องมี: วันที่ 28 ธ.ค. 69 งานค้าง 10 รายข้ามคืนเพราะเหตุที่ "ซ่อมเองได้ทั้งนั้น"
แต่ไม่มีใครคอยซ่อม — บริดจ์ถือโค้ดเก่าในหน่วยความจำหลังแก้ไฟล์, บริดจ์ฟัง port อยู่
แต่ไม่ตอบ /health, Chrome ซากค้างยึดโปรไฟล์, และ callback ชี้ไปเว็บเก่าที่ตายแล้ว
กว่าจะรู้ก็ตอนลูกค้าทักมาต่อว่า

ตัวนี้ซ่อมเฉพาะที่ "รู้คำตอบแน่นอน" เท่านั้น เรื่องที่ต้องแก้โค้ด (TradingView
เปลี่ยน DOM) ไม่ซ่อมเอง แต่เรียก qvxcanary.py มาบอกว่าพังขั้นไหน แล้วแจ้งเตือน

ห้ามไล่ฆ่า chrome/python เป็นวงกว้าง — เครื่องนี้มีงานโปรเจกต์อื่นรันอยู่ด้วย
ทุกจุดที่ฆ่าต้องกรองด้วย command line ว่าเป็นของบอทจริง
#>

$ErrorActionPreference = "Continue"
$BOT      = "C:\Users\User\OneDrive\Desktop\Bot Tradingview"
$PY       = "C:\Users\User\AppData\Local\Programs\Python\Python313\python.exe"
$LOG      = "C:\Users\User\tv-bridge.log"
$HEAL     = "C:\Users\User\qvx-selfheal.log"
$PROFILE_ = "tv-bot-chrome"
$PORT     = 8787
$WANT_CB  = "https://quantvisionx.com/api/tradingview/callback"
$CANARY_EVERY_MIN = 30
$STATE    = "C:\Users\User\qvx-selfheal-state.json"

function Say($m) {
  $line = "{0}  {1}" -f (Get-Date -Format "yyyy-MM-dd HH:mm:ss"), $m
  Write-Output $line
  Add-Content -Path $HEAL -Value $line -Encoding UTF8
}

function Get-Bridge {
  Get-CimInstance Win32_Process -Filter "Name like '%python%'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*tv_bridge.py*" }
}

function Test-Health {
  try {
    $r = Invoke-WebRequest -Uri "http://127.0.0.1:$PORT/health" -UseBasicParsing -TimeoutSec 12
    return (ConvertFrom-Json $r.Content)
  } catch { return $null }
}

function Kill-BotChrome {
  # เฉพาะ Chrome ที่ใช้โปรไฟล์ของบอทเท่านั้น ของโปรเจกต์อื่นห้ามแตะ
  $n = 0
  Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" -ErrorAction SilentlyContinue |
    Where-Object { $_.CommandLine -like "*$PROFILE_*" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $n++ }
  Get-CimInstance Win32_Process -Filter "Name='chromedriver.exe'" -ErrorAction SilentlyContinue |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue; $n++ }
  return $n
}

function Start-Bridge {
  Remove-Item "C:\$PROFILE_\DevToolsActivePort" -Force -ErrorAction SilentlyContinue
  Remove-Item "C:\$PROFILE_\SingletonLock"      -Force -ErrorAction SilentlyContinue
  $cmd = 'cmd.exe /c "chcp 65001 >nul & set PYTHONIOENCODING=utf-8 & cd /d "' + $BOT + '" & echo [selfheal start %date% %time%] >> ' + $LOG + ' & "' + $PY + '" -u tv_bridge.py >> ' + $LOG + ' 2>&1"'
  Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd } | Out-Null
  Start-Sleep -Seconds 20
}

function Restart-Bridge($why) {
  Say "รีสตาร์ตบริดจ์ — $why"
  Get-Bridge | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  Start-Sleep -Seconds 4
  [void](Kill-BotChrome)
  Start-Sleep -Seconds 3
  Start-Bridge
  if (Test-Health) { Say "บริดจ์กลับมาแล้ว" } else { Say "!! บริดจ์ยังไม่ตอบหลังรีสตาร์ต" }
}

# ---- 1) callback ต้องชี้เว็บจริง ----
# เคยชี้ไป Vercel ตัวเก่าที่ตายแล้ว งานสำเร็จบน TradingView แต่หน้าเว็บค้าง "รอคิวบอท" ตลอดกาล
$envFile = Join-Path $BOT ".env"
$cb = (Get-Content $envFile -ErrorAction SilentlyContinue | Where-Object { $_ -match '^TRADEPULSE_CALLBACK_URL\s*=' })
if ($cb -and ($cb -split '=', 2)[1].Trim() -ne $WANT_CB) {
  Copy-Item $envFile ($envFile + ".bak-" + (Get-Date -Format "yyyyMMddHHmmss")) -Force
  $txt = (Get-Content $envFile -Raw) -replace '(?m)^TRADEPULSE_CALLBACK_URL\s*=.*$', "TRADEPULSE_CALLBACK_URL=$WANT_CB"
  [IO.File]::WriteAllText($envFile, $txt, (New-Object Text.UTF8Encoding($false)))
  Say "แก้ callback ให้ชี้ $WANT_CB แล้ว"
  Restart-Bridge "callback url เปลี่ยน"
}

# ---- 2) task ต้องเป็น S4U ----
# Interactive = รันได้เฉพาะตอนมีคนล็อกอินหน้าจอ พอหน้าจอหลุด บริดจ์ปลุกตัวเองไม่ได้เลย
$t = Get-ScheduledTask -TaskName "TradePulseTVBridge" -ErrorAction SilentlyContinue
if ($t -and $t.Principal.LogonType -ne "S4U") {
  try {
    Set-ScheduledTask -TaskName "TradePulseTVBridge" `
      -Principal (New-ScheduledTaskPrincipal -UserId "$env:COMPUTERNAME\User" -LogonType S4U -RunLevel Highest) | Out-Null
    Say "เปลี่ยน task เป็น S4U แล้ว (เดิม $($t.Principal.LogonType) — รันไม่ได้ถ้าไม่มีคนล็อกอิน)"
  } catch { Say "เปลี่ยน task เป็น S4U ไม่สำเร็จ: $_" }
}

# ---- 3) บริดจ์ต้องรันอยู่ และต้องตอบได้ ----
$proc   = Get-Bridge
$health = Test-Health
if (-not $proc) {
  Restart-Bridge "ไม่มีโพรเซสบริดจ์"
} elseif (-not $health) {
  # ฟัง port อยู่แต่ไม่ตอบ = ค้าง ปล่อยไว้คิวจะไม่เดินเลย
  Restart-Bridge "บริดจ์ไม่ตอบ /health"
} else {
  # ---- 4) โค้ดใหม่กว่าโพรเซส = ยังถือของเก่าในหน่วยความจำ ----
  # กับดักที่เสียเวลาไปเป็นชั่วโมงเมื่อ 28 ธ.ค. 69: แก้ไฟล์แล้วแต่ลืมว่า
  # ตัวคุมงานแอบปลุกบริดจ์ขึ้นมาก่อนหน้านั้น มันเลยยังรันโค้ดเก่าทุกงาน
  $start = $proc[0].CreationDate
  $newer = Get-ChildItem $BOT -Filter "*.py" -ErrorAction SilentlyContinue |
           Where-Object { $_.LastWriteTime -gt $start }
  # รีสตาร์ตเฉพาะตอนคิวว่าง — รีสตาร์ตทิ้งคิว งานลูกค้าที่รออยู่จะหายไปเงียบ ๆ
  if ($newer -and $health.queue -eq 0) {
    Restart-Bridge ("โค้ดใหม่กว่าโพรเซส: " + (($newer | Select-Object -First 4 | ForEach-Object { $_.Name }) -join ", "))
  }
  elseif ($newer) {
    Say ("โค้ดใหม่กว่าโพรเซสแล้ว แต่คิวยังมี " + $health.queue + " งาน — รอคิวว่างก่อนค่อยรีสตาร์ต")
  }
  # ---- 5) Chrome ซากค้างตอนคิวว่าง ----
  elseif ($health.queue -eq 0) {
    $zombies = Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" -ErrorAction SilentlyContinue |
               Where-Object { $_.CommandLine -like "*$PROFILE_*" -and ((Get-Date) - $_.CreationDate).TotalMinutes -gt 10 }
    if ($zombies) {
      $n = Kill-BotChrome
      Say "เก็บซาก Chrome ของบอท $n ตัว (คิวว่างแต่ยังค้างเกิน 10 นาที)"
    }
  }
}

# ---- 6) canary: TradingView เปลี่ยนหน้าเว็บหรือยัง ----
# ซ่อมเองไม่ได้ ต้องแก้โค้ด — แต่ต้อง "รู้ก่อนลูกค้า" ไม่ใช่รอให้ทักมาต่อว่า
$last = $null
if (Test-Path $STATE) { try { $last = (ConvertFrom-Json (Get-Content $STATE -Raw)).lastCanary } catch {} }
$due = (-not $last) -or (((Get-Date) - [datetime]$last).TotalMinutes -ge $CANARY_EVERY_MIN)
$h2 = Test-Health
if ($due -and $h2 -and $h2.queue -eq 0) {
  $canary = Join-Path $BOT "qvxcanary.py"
  if (Test-Path $canary) {
    $out = & $PY -X utf8 $canary 2>&1
    $code = $LASTEXITCODE
    $summary = ($out | Where-Object { $_ -match '^SUMMARY' } | Select-Object -Last 1)
    if ($code -ne 0) {
      Say "CANARY พัง: $summary"
      ($out | Where-Object { $_ -match '^FAIL' }) | ForEach-Object { Say "  $_" }
    } else {
      Say "canary ผ่านครบทุกขั้น"
    }
    @{ lastCanary = (Get-Date).ToString("o"); lastResult = "$summary" } | ConvertTo-Json | Set-Content $STATE -Encoding UTF8
  }
}
