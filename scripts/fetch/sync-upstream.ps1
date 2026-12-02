param(
  [string]$Ref = "main",
  [switch]$NoMirror
)

# Fetch source snapshots of the two upstream repositories without git.
#
#   npm run sync
# The Tauri shell does not vendor either repository: the web build is the
# deployment artifact, and the source is here for license/reference and for
# the Linux build workflow.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$upstream = Join-Path $root "upstream"
$tmp = Join-Path $env:TEMP "phitex-upstream-$([guid]::NewGuid().ToString('N'))"
New-Item -ItemType Directory -Force $upstream, $tmp | Out-Null

function Get-Repo([string]$repo, [string]$name) {
  $zip = Join-Path $tmp "$name.zip"
  $url = "https://codeload.github.com/$repo/zip/refs/heads/$Ref"
  Write-Host "download $url"
  Invoke-WebRequest -Uri $url -OutFile $zip -TimeoutSec 600
  Expand-Archive -Path $zip -DestinationPath $tmp -Force
  $src = Get-ChildItem $tmp -Directory | Where-Object { $_.Name -like "$name-*" } | Select-Object -First 1
  if (-not $src) { throw "cannot find extracted $name" }
  $dst = Join-Path $upstream $name
  if (Test-Path $dst) { Remove-Item $dst -Recurse -Force }
  Move-Item $src.FullName $dst
}

Get-Repo "accl-kaust/PhiTeX-frontends" "PhiTeX-frontends"
Get-Repo "accl-kaust/PhiTeX" "PhiTeX"
Remove-Item $tmp -Recurse -Force

$frontends = Join-Path $upstream "PhiTeX-frontends"
if (-not $NoMirror) {
  Write-Host "mirror the deployed demo build"
  node (Join-Path $root "scripts/fetch/mirror-demo.mjs") --frontends $frontends
}
Write-Host "upstream snapshots: $upstream"
