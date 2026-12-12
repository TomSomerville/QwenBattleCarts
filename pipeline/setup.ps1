# BattleCarts pipeline setup: downloads ComfyUI portable (NVIDIA, CUDA 13 / Python 3.13 build)
# and the two model checkpoints. Safe to re-run; skips anything already present.
#   powershell -ExecutionPolicy Bypass -File pipeline\setup.ps1
$ErrorActionPreference = 'Stop'
$root   = Split-Path -Parent $PSScriptRoot
$tools  = Join-Path $root 'tools'
$comfy  = Join-Path $tools 'ComfyUI_windows_portable'
$ckpt   = Join-Path $comfy 'ComfyUI\models\checkpoints'
$sevenZ = 'C:\Program Files\7-Zip\7z.exe'
New-Item -ItemType Directory -Force $tools | Out-Null

function Get-File($url, $dest) {
  if (Test-Path $dest) { Write-Host "  have $(Split-Path -Leaf $dest)"; return }
  Write-Host "  downloading $url"
  & curl.exe -L --fail -C - -o "$dest.part" $url
  if ($LASTEXITCODE -ne 0) { throw "download failed: $url" }
  Move-Item "$dest.part" $dest
}

Write-Host '[1/3] ComfyUI portable'
if (-not (Test-Path (Join-Path $comfy 'run_nvidia_gpu.bat'))) {
  if (-not (Test-Path $sevenZ)) { throw '7-Zip is required: winget install 7zip.7zip' }
  $archive = Join-Path $tools 'ComfyUI_windows_portable_nvidia.7z'
  Get-File 'https://github.com/Comfy-Org/ComfyUI/releases/latest/download/ComfyUI_windows_portable_nvidia.7z' $archive
  & $sevenZ x -y "-o$tools" $archive | Out-Null
  Remove-Item $archive
} else { Write-Host '  already installed' }

Write-Host '[2/3] Model checkpoints (~14 GB)'
Get-File 'https://huggingface.co/stabilityai/stable-diffusion-xl-base-1.0/resolve/main/sd_xl_base_1.0.safetensors' (Join-Path $ckpt 'sd_xl_base_1.0.safetensors')
Get-File 'https://huggingface.co/Comfy-Org/hunyuan3D_2.1_repackaged/resolve/main/hunyuan_3d_v2.1.safetensors' (Join-Path $ckpt 'hunyuan_3d_v2.1.safetensors')

Write-Host '[3/3] Blender'
$cfg = Get-Content (Join-Path $PSScriptRoot 'pipeline.config.json') -Raw | ConvertFrom-Json
if (Test-Path $cfg.blender) { Write-Host "  found $($cfg.blender)" }
else { Write-Warning "Blender not found at $($cfg.blender). Install it (winget install BlenderFoundation.Blender) and update pipeline.config.json" }

Write-Host "`nDone. Next:  pipeline\start-comfy.bat   then   pipeline\pipeline.bat build kart_comet"
