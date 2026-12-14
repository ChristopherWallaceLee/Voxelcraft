# Push this folder to a new GitHub repo named voxelcraft-mp.
# Usage:  .\push-to-github.ps1 YOUR_GITHUB_USERNAME
# Before running: create an EMPTY repo named "voxelcraft-mp" on github.com
# (public or private, no README/licence files). GitHub may open a sign-in
# browser window on the first push — that's expected.
param([string]$UserName)
if (-not (Get-Command git -ErrorAction SilentlyContinue)) {
  $env:Path = "C:\Program Files\Git\cmd;$env:Path"
}
if (-not $UserName) { $UserName = Read-Host "Your GitHub username" }
Set-Location $PSScriptRoot
if (-not (git remote 2>$null | Select-String '^origin$')) {
  git remote add origin "https://github.com/$UserName/voxelcraft-mp.git"
  Write-Host "remote origin -> https://github.com/$UserName/voxelcraft-mp.git"
} else {
  Write-Host "remote origin already set:"; git remote get-url origin
}
git push -u origin main
Write-Host "Done. Repo: https://github.com/$UserName/voxelcraft-mp"
