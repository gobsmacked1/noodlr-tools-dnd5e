# Builds and zips a release: module.zip with module.json, dist/, lang/, README, changelog, LICENSE.
# Runs the same gates as CI first, and checks that package.json and module.json agree.
$ErrorActionPreference = "Stop"
Set-Location (Split-Path $PSScriptRoot -Parent)

$pkg = Get-Content package.json -Raw | ConvertFrom-Json
$mod = Get-Content module.json -Raw | ConvertFrom-Json
if ($pkg.version -ne $mod.version) { throw "package.json $($pkg.version) and module.json $($mod.version) disagree" }
if ($mod.download -notlike "*/v$($mod.version)/module.zip") { throw "module.json download does not point at v$($mod.version)" }

foreach ($step in "check", "lint", "format:check", "test", "build") {
  npm run $step --silent
  if ($LASTEXITCODE -ne 0) { throw "npm run $step failed" }
}

Remove-Item module.zip -ErrorAction SilentlyContinue
Compress-Archive -Path module.json, dist, lang, README.md, changelog.md, LICENSE -DestinationPath module.zip
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead("$PWD\module.zip")
# As they are: Windows PowerShell 5 writes "dist\…" (0.14.4 went out so); run this with pwsh.
$names = $zip.Entries | ForEach-Object { $_.FullName }
$zip.Dispose()
foreach ($need in "module.json", "dist/noodlr-tools-dnd5e.js", "lang/en.json") {
  if ($names -notcontains $need) { throw "module.zip is missing $need" }
}
Write-Host "packaged v$($mod.version) - module.zip, $($names.Count) entries"
