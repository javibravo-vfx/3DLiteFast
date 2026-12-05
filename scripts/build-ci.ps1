# Run inside the activated conda-forge SDK environment.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$prefix = $env:CONDA_PREFIX
if (-not $prefix) { throw "Conda SDK environment is not active" }
$sdk = Join-Path $prefix "Library"
$build = Join-Path $root "build-win64"
$dist = Join-Path $root "dist/3DLiteFast"
function Check([string]$message) { if ($LASTEXITCODE -ne 0) { throw $message } }
$env:Path = "$sdk/bin;$prefix;$env:Path"
# Show the exact installed SDK layout in the CI log.
conda list
Get-ChildItem $sdk -Recurse -Filter pxrConfig.cmake | Select-Object -ExpandProperty FullName
Get-ChildItem $sdk -Recurse -Filter '*usdImagingGL*' | Select-Object -ExpandProperty FullName
# Build the native Alembic library (Ogawa and HDF5-independent preview).
$abcSrc=Join-Path $env:RUNNER_TEMP "alembic-src"
$abcBuild=Join-Path $env:RUNNER_TEMP "alembic-build"
$abcInstall=Join-Path $env:RUNNER_TEMP "alembic-install"
git clone --depth 1 --branch 1.8.12 https://github.com/alembic/alembic.git $abcSrc
Check "Alembic source checkout failed"
cmake -S $abcSrc -B $abcBuild -G "Visual Studio 17 2022" -A x64 "-DCMAKE_PREFIX_PATH=$sdk" "-DCMAKE_INSTALL_PREFIX=$abcInstall" -DUSE_HDF5=OFF -DUSE_TESTS=OFF -DUSE_BINARIES=OFF -DUSE_PYALEMBIC=OFF -DALEMBIC_SHARED_LIBS=OFF
Check "Alembic configure failed"
cmake --build $abcBuild --config Release --parallel 4
Check "Alembic build failed"
cmake --install $abcBuild --config Release
Check "Alembic install failed"
cmake -S $root -B $build -G "Visual Studio 17 2022" -A x64 "-DCMAKE_PREFIX_PATH=$abcInstall;$sdk;$prefix" "-DPython3_ROOT_DIR=$prefix" "-DPython_ROOT_DIR=$prefix" -DBUILD_TESTING=ON
Check "CMake configure failed"
cmake --build $build --config Release --parallel 4
Check "Build failed"
ctest --test-dir $build -C Release --output-on-failure
Check "Core tests failed"
cmake --install $build --config Release --prefix $dist
Check "Install failed"
$exe = Join-Path $dist "3DLiteFast.exe"
# Preserve OpenUSD's installed plugInfo.json layout and relative library paths.
# Stage only runtime files; do not copy CMake, headers, .lib or debug symbols.
$runtime = Join-Path $dist "usd-runtime"
New-Item -ItemType Directory -Force $runtime | Out-Null
foreach ($folder in @("lib/usd","bin/usd","plugin","share/usd")) {
    $p = Join-Path $sdk $folder
    if(Test-Path $p){
        $target = Join-Path $runtime $folder
        New-Item -ItemType Directory -Force (Split-Path -Parent $target) | Out-Null
        Copy-Item $p $target -Recurse
    }
}
# Conda's common SDK directory holds dependencies for Qt/OpenUSD.
# Initial development bundle deliberately contains the full native DLL set.
# Later measure and trim dependencies only after the clean-environment smoke test.
Get-ChildItem "$sdk/bin" -File -Filter "*.dll" | Copy-Item -Destination $dist -Force
Get-ChildItem "$prefix" -File -Filter "python*.dll" | Copy-Item -Destination $dist -Force
foreach ($folder in @("bin","lib","plugin")) {
    $p=Join-Path $sdk $folder
    if(Test-Path $p){
        $target=Join-Path $runtime $folder
        New-Item -ItemType Directory -Force $target | Out-Null
        # Some plugin metadata refers to native DLLs via relative paths.
        if($folder -ne "plugin"){
            Get-ChildItem $p -File -Filter "*.dll" | Copy-Item -Destination $target -Force
        }
    }
}
# Qt platform plugin layout can be under Library/plugins or Library/lib/qt6/plugins.
$qtPlugins = @("$sdk/plugins","$sdk/lib/qt6/plugins","$sdk/lib/qt/plugins") | Where-Object { Test-Path "$_/platforms/qwindows.dll" } | Select-Object -First 1
if(-not $qtPlugins){
    $qwindows=Get-ChildItem $sdk -Recurse -Filter qwindows.dll | Select-Object -First 1
    if($qwindows){$qtPlugins=Split-Path -Parent $qwindows.DirectoryName}
}
if(-not $qtPlugins){ throw "Qt Windows platform plugin not found" }
foreach($folder in @("platforms","styles","imageformats","iconengines")){
    if(Test-Path "$qtPlugins/$folder"){Copy-Item "$qtPlugins/$folder" $dist -Recurse}
}
Copy-Item "$root/README.md" $dist
Copy-Item "$root/examples" $dist -Recurse
# Preserve dependency metadata and license files for the development artifact.
$notices=Join-Path $dist "third-party"
New-Item -ItemType Directory -Force $notices | Out-Null
conda list --explicit | Set-Content "$notices/conda-explicit.txt"
Copy-Item "$abcSrc/LICENSE.txt" "$notices/Alembic-LICENSE.txt"
foreach($meta in Get-ChildItem "$prefix/conda-meta" -Filter "*.json"){
    $pkg=Get-Content $meta.FullName -Raw | ConvertFrom-Json
    if($pkg.link.source -and (Test-Path "$($pkg.link.source)/info/licenses")){
        $dest=Join-Path $notices $pkg.name
        Copy-Item "$($pkg.link.source)/info/licenses" $dest -Recurse
    }
}
# Generate fixtures with the SDK, then test the native EXE with no SDK in PATH.
$fixtures=Join-Path $env:RUNNER_TEMP "litefast-fixtures"
python "$root/scripts/generate-smoke-fixtures.py" "$root/examples/studio.usda" $fixtures
Check "Fixture generation failed"
& "$build/Release/abc_fixture.exe" "$fixtures/triangle.abc"
Check "Alembic fixture generation failed"
$oldPath=$env:Path
$oldPlugin=$env:PXR_PLUGINPATH_NAME
$oldQt=$env:QT_PLUGIN_PATH
$oldPython=$env:PYTHONPATH
$env:Path="$env:SystemRoot/System32;$env:SystemRoot"
Remove-Item Env:PXR_PLUGINPATH_NAME,Env:QT_PLUGIN_PATH,Env:PYTHONPATH -ErrorAction SilentlyContinue
$reports=Join-Path $root "smoke-reports"
New-Item -ItemType Directory -Force $reports | Out-Null
function Validate([string]$asset,[string]$label,[bool]$full) {
    $report=Join-Path $reports "$label.json"
    $arguments=@("--validate-only", ('"' + $asset + '"'), ('"' + $report + '"'))
    if($full){$arguments+="--load-all"}
    $proc=Start-Process -FilePath $exe -ArgumentList $arguments -PassThru -WorkingDirectory $dist
    if(-not $proc.WaitForExit(60000)){$proc.Kill();throw "Native USD smoke timed out: $label"}
    if($proc.ExitCode -ne 0){throw "Native USD smoke failed: $label (code $($proc.ExitCode))"}
    if(-not (Test-Path $report)){throw "No native report: $label"}
    $json=Get-Content $report -Raw | ConvertFrom-Json
    if(-not $json.opened){throw "Cannot open $label"}
    Write-Host "$label - prims: $($json.prims), radius: $($json.radius)"
    return $json
}
try {
    foreach($extension in @("usda","usd","usdc","usdz")){
        $asset=if($extension -eq "usda"){"$root/examples/studio.usda"}else{"$fixtures/studio.$extension"}
        $result=Validate $asset $extension $false
        if($result.prims -ne 4 -or $result.radius -le 0 -or $result.triangles -le 0){throw "Unexpected composition: $extension"}
    }
    foreach($extension in @("obj","glb","abc")){
        $result=Validate "$fixtures/triangle.$extension" $extension $false
        if($result.triangles -ne 1){throw "Unexpected geometry: $extension"}
    }
    # The offscreen test validates the real empty window layout without a GPU.
    $oldPlatform=$env:QT_QPA_PLATFORM
    $env:QT_QPA_PLATFORM="offscreen"
    try{
        $layoutReport=Join-Path $reports "ui-layout.json"
        $proc=Start-Process -FilePath $exe -ArgumentList @("--ui-layout-test", ('"' + $layoutReport + '"')) -PassThru -WorkingDirectory $dist
        if(-not $proc.WaitForExit(30000)){$proc.Kill();throw "UI layout smoke timed out"}
        if($proc.ExitCode -ne 0){throw "UI layout smoke failed ($($proc.ExitCode))"}
        $ui=Get-Content $layoutReport -Raw | ConvertFrom-Json
        if(-not $ui.ok){throw "Window layout failed"}
        Write-Host "UI layout: header $($ui.header), footer $($ui.footer), viewport $($ui.canvas) of $($ui.height)"
    } finally {$env:QT_QPA_PLATFORM=$oldPlatform}
    $deferred=Validate "$root/examples/payload.usda" "payload-deferred" $false
    $loaded=Validate "$root/examples/payload.usda" "payload-loaded" $true
    if($deferred.prims -ge $loaded.prims -or $loaded.prims -ne 4){throw "Payload composition mismatch"}
} finally {
    $env:Path=$oldPath;$env:PXR_PLUGINPATH_NAME=$oldPlugin;$env:QT_PLUGIN_PATH=$oldQt;$env:PYTHONPATH=$oldPython
}
Write-Host "Native 3D smoke tests passed with isolated PATH."
