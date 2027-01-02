# Docs Editor を、指定したフォルダを開いた状態で出す(Windows に最初から入っている PowerShell だけで動く。インストール不要)。
# 使い方: powershell -NoProfile -ExecutionPolicy Bypass -File doc_serve.ps1 -Root <Docs のフォルダ> [-Port 8792]
#   この PC の中だけ(localhost)で待ち受け、ブラウザで直す画面を開く。窓を閉じると終わる。
#   読み書きできるのは Root の中だけ。書けるのは .md と index.html だけ。
param(
  [Parameter(Mandatory = $true)][string]$Root,
  [int]$Port = 8792,
  [switch]$NoBrowser
)
$ErrorActionPreference = "Stop"
$Root = (Resolve-Path -LiteralPath $Root).Path.TrimEnd('\')
$Tool = $PSScriptRoot
$utf8 = New-Object System.Text.UTF8Encoding($false)
$types = @{ ".html" = "text/html; charset=utf-8"; ".js" = "text/javascript; charset=utf-8"; ".css" = "text/css; charset=utf-8";
  ".md" = "text/plain; charset=utf-8"; ".json" = "application/json; charset=utf-8"; ".svg" = "image/svg+xml"; ".png" = "image/png";
  ".jpg" = "image/jpeg"; ".jpeg" = "image/jpeg"; ".gif" = "image/gif"; ".txt" = "text/plain; charset=utf-8" }

# 空いている番号で待ち受ける(同じ番号が使われていたら次へ)
$listener = $null
for ($p = $Port; $p -lt $Port + 20; $p++) {
  $l = New-Object System.Net.HttpListener
  $l.Prefixes.Add("http://localhost:$p/")
  try { $l.Start(); $listener = $l; $Port = $p; break } catch { $l.Close() }
}
if (-not $listener) { Write-Host "待ち受けできない(番号 $Port から 20 個が使用中)"; exit 1 }

function Inside([string]$rel) {   # Root の中の道だけ通す
  if ([string]::IsNullOrEmpty($rel)) { return $null }
  $full = [System.IO.Path]::GetFullPath((Join-Path $Root ($rel -replace '/', '\')))
  if (-not $full.StartsWith($Root + '\', [System.StringComparison]::OrdinalIgnoreCase)) { return $null }
  return $full
}
function Send($ctx, [int]$code, [string]$type, [byte[]]$bytes) {
  $r = $ctx.Response
  $r.StatusCode = $code; $r.ContentType = $type
  $r.Headers["Cache-Control"] = "no-store"
  $r.ContentLength64 = $bytes.Length
  $r.OutputStream.Write($bytes, 0, $bytes.Length); $r.OutputStream.Close()
}
function SendText($ctx, [int]$code, [string]$text, [string]$type = "text/plain; charset=utf-8") { Send $ctx $code $type $utf8.GetBytes($text) }
function SendFile($ctx, [string]$f) {
  if (-not $f -or -not (Test-Path -LiteralPath $f -PathType Leaf)) { SendText $ctx 404 "無い"; return }
  $t = $types[[System.IO.Path]::GetExtension($f).ToLower()]; if (-not $t) { $t = "application/octet-stream" }
  Send $ctx 200 $t ([System.IO.File]::ReadAllBytes($f))
}
function Json([object]$o) { return ($o | ConvertTo-Json -Compress -Depth 4) }

$url = "http://localhost:$Port/"
Write-Host "Docs のフォルダ: $Root"
Write-Host "直す画面: $url   (この窓を閉じると終わる)"
if (-not $NoBrowser) { Start-Process $url }

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    try {
      $req = $ctx.Request
      $path = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)
      $q = @{}
      foreach ($kv in $req.Url.Query.TrimStart('?').Split('&')) {
        if ($kv) { $i = $kv.IndexOf('='); if ($i -gt 0) { $q[[System.Uri]::UnescapeDataString($kv.Substring(0, $i))] = [System.Uri]::UnescapeDataString($kv.Substring($i + 1).Replace('+', ' ')) } }
      }
      $m = $req.HttpMethod
      if ($path -eq "/" -or $path -eq "/editor.html") { SendFile $ctx (Join-Path $Tool "editor.html") }
      elseif ($path -eq "/doc_render.js" -or $path -eq "/editor.js") { SendFile $ctx (Join-Path $Tool $path.TrimStart('/')) }
      elseif ($path -eq "/api/info") { SendText $ctx 200 (Json @{ name = (Split-Path $Root -Leaf); root = $Root }) "application/json; charset=utf-8" }
      elseif ($path -eq "/api/list") {
        $files = @(Get-ChildItem -LiteralPath $Root -Recurse -File | Where-Object { $_.FullName.Substring($Root.Length + 1) -notmatch '(^|\\)\.' } |
          ForEach-Object { $_.FullName.Substring($Root.Length + 1).Replace('\', '/') })
        SendText $ctx 200 (Json @{ files = $files }) "application/json; charset=utf-8"
      }
      elseif ($path -eq "/api/file") {
        $f = Inside $q["p"]
        if (-not $f) { SendText $ctx 403 "フォルダの外は扱えない" }
        elseif ($m -eq "GET") { SendFile $ctx $f }
        elseif ($m -eq "PUT") {
          if ($f -notmatch '\.md$' -and (Split-Path $f -Leaf) -ne "index.html") { SendText $ctx 403 "書けるのは .md と index.html だけ" }
          else {
            $sr = New-Object System.IO.StreamReader($req.InputStream, $utf8); $text = $sr.ReadToEnd(); $sr.Close()
            $dir = Split-Path $f -Parent; if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Path $dir -Force | Out-Null }
            $tmp = "$f.tmp"; [System.IO.File]::WriteAllText($tmp, $text, $utf8)   # 書き終わってから置き換える
            Move-Item -LiteralPath $tmp -Destination $f -Force
            SendText $ctx 200 "ok"
          }
        }
        elseif ($m -eq "DELETE") {
          if ($f -notmatch '\.md$') { SendText $ctx 403 "消せるのは .md だけ" }
          else { if (Test-Path -LiteralPath $f) { Remove-Item -LiteralPath $f }; SendText $ctx 200 "ok" }
        }
        else { SendText $ctx 405 "使えない" }
      }
      else { SendText $ctx 404 "無い: $path" }
    } catch {
      try { SendText $ctx 500 $_.Exception.Message } catch { }
    }
  }
} finally { $listener.Stop() }
