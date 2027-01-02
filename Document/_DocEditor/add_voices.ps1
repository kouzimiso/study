# 読み上げに使う Windows の声のうち、足りない言語だけを Microsoft(Windows Update)から入れる。
# 使い方: StartStudy.bat から動く。-Check を付けると調べるだけで、何も入れない。
#   管理者の許可が要るのは、足りない声があるときだけ(Windows の確認画面で「はい」を押す)。
param([string[]]$Lang = @("ja-JP", "en-US", "zh-CN", "ko-KR"), [switch]$Check, [switch]$Elevated)
$ErrorActionPreference = "Stop"

function Get-MissingVoice {   # ブラウザが使う声(OneCore)が無い言語
  $have = @(Get-ChildItem "HKLM:\SOFTWARE\Microsoft\Speech_OneCore\Voices\Tokens" -ErrorAction SilentlyContinue |
    ForEach-Object { if ($_.PSChildName -match '^MSTTS_V\d+_([a-z]{2})([A-Z]{2})') { $Matches[1] + "-" + $Matches[2] } })
  @($Lang | Where-Object { $have -notcontains $_ })
}

$missing = @(Get-MissingVoice)
if (-not $missing.Count) { Write-Host "声はそろっている: $($Lang -join ', ')"; exit 0 }
Write-Host "足りない声: $($missing -join ', ')"
if ($Check) { exit 0 }

$me = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
  if ($Elevated) { Write-Host "管理者になれなかった"; exit 1 }
  Write-Host "Windows の確認画面で「はい」を押す(声を入れるため)"
  try {
    $p = Start-Process powershell -Verb RunAs -Wait -PassThru -ArgumentList "-NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Elevated"
  } catch { Write-Host "許可されなかったので、何も入れていない"; exit 1 }
  $left = @(Get-MissingVoice)
  if ($left.Count) { Write-Host "入らなかった声: $($left -join ', ')(終了コード $($p.ExitCode))。PC を再起動して、もう一度試す"; exit 1 }
  Write-Host "声がそろった。ブラウザを全部閉じてから、index.html を開き直す"
  exit 0
}

$failed = $false
foreach ($l in $missing) {
  foreach ($part in "Basic", "TextToSpeech") {   # 声は その言語の基本の部品が先に要る
    $name = "Language.$part~~~$l~0.0.1.0"
    try {
      if ((Get-WindowsCapability -Online -Name $name).State -ne "Installed") {
        Write-Host "入れている: $name(数分かかることがある)"
        Add-WindowsCapability -Online -Name $name | Out-Null
      }
    } catch { Write-Host "失敗: $name - $($_.Exception.Message)"; $failed = $true }
  }
}
if ($failed) { Start-Sleep -Seconds 20; exit 1 }
exit 0
