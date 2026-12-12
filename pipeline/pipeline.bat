@echo off
rem BattleCarts asset pipeline - runs with ComfyUI's embedded Python (Pillow + numpy included).
set PY=%~dp0..\tools\ComfyUI_windows_portable\python_embeded\python.exe
if not exist "%PY%" (
  echo ComfyUI portable not found. Run:  powershell -ExecutionPolicy Bypass -File "%~dp0setup.ps1"
  exit /b 1
)
"%PY%" -s "%~dp0bc_pipeline.py" %*
