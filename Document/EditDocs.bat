@echo off
rem Docs Editor: open this folder in the editor (PowerShell only, nothing to install). Close this window to stop.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0_DocEditor\doc_serve.ps1" -Root "%~dp0."
