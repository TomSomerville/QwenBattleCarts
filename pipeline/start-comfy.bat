@echo off
rem Starts the project's ComfyUI on port 8189 (port 8188 is left free for ComfyUI Desktop).
rem Web UI: http://127.0.0.1:8189
cd /d "%~dp0..\tools\ComfyUI_windows_portable"
.\python_embeded\python.exe -s ComfyUI\main.py --windows-standalone-build --listen 127.0.0.1 --port 8189 --disable-auto-launch %*
