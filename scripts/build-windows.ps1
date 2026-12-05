param(
    [Parameter(Mandatory=$true)][string]$UsdRoot,
    [Parameter(Mandatory=$true)][string]$QtRoot,
    [switch]$Package
)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$usd = (Resolve-Path $UsdRoot).Path
$qt = (Resolve-Path $QtRoot).Path
$build = Join-Path $root "build-win64"
$dist = Join-Path $root "dist/3DLiteFast"
function Check([string]$message) { if ($LASTEXITCODE -ne 0) { throw $message } }
$env:Path = "$qt/bin;$usd/bin;$usd/lib;$env:Path"
cmake -S $root -B $build -G "Visual Studio 17 2022" -A x64 "-DCMAKE_PREFIX_PATH=$qt;$usd" -DBUILD_TESTING=ON
Check "CMake configure failed"
cmake --build $build --config Release --parallel
Check "Build failed"
ctest --test-dir $build -C Release --output-on-failure
Check "Tests failed"
if (-not $Package) { exit 0 }
if (Test-Path $dist) { Remove-Item -Recurse -Force $dist }
cmake --install $build --config Release --prefix $dist
Check "Install failed"
$exe = Join-Path $dist "3DLiteFast.exe"
& "$qt/bin/windeployqt.exe" --release --no-translations $exe
Check "Qt deployment failed"
# Preserve the OpenUSD install's plugin directory structure. Put link-time
# dependencies next to the exe so no PATH edits are required on user machines.
$runtime = Join-Path $dist "usd-runtime"
New-Item -ItemType Directory -Path $runtime -Force | Out-Null
foreach ($folder in @("bin","lib","plugin","share","licenses")) {
    $p = Join-Path $usd $folder
    if (Test-Path $p) { Copy-Item $p $runtime -Recurse }
}
foreach ($folder in @("bin","lib")) {
    $p = Join-Path $usd $folder
    if (Test-Path $p) { Get-ChildItem $p -File -Filter "*.dll" | Copy-Item -Destination $dist -Force }
}
Copy-Item "$root/README.md" $dist
Copy-Item "$root/examples" $dist -Recurse
Write-Host "Portable staging: $dist"
Write-Warning "Before publishing, test on a clean Windows PC with an OpenGL 4.5 GPU, audit bundled third-party license files and verify no development PATH dependency."
