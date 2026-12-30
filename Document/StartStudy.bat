@echo off
rem Open the textbook in Edge. If Windows lacks a voice (Japanese, English, Chinese, Korean), install it from Microsoft.
start "" msedge "%~dp0index.html"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_DocEditor\add_voices.ps1"
if errorlevel 1 pause
