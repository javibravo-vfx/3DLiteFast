# 3D Lite Fast
> v0.1.0-dev · USD-first native viewer · Windows x64 target

Independent companion to Photo Lite Fast and VFX Explorer. Read-only, no
installation of the viewer, file association or registry changes. The only
preference file is the optional navigation INI beside the executable.

## Status
Initial source prototype, not a released binary. The pure C++ camera and input
policy are tested. The complete Qt/OpenUSD graphics build, plugin loading,
visual fidelity and portable runtime must be validated on a Windows GPU runner.
No claims about first-frame time, RAM, textures or compatibility until measured.

## Initial implementation
- OpenUSD stage composition for USD, USDA, USDC and USDZ, using Hydra Storm.
- Open via command line, file chooser or drag and drop; one background stage
  opening job at a time. Quick opens start with payloads deferred, not flattened.
  Explicit Load payloads reopens the stage with all payloads loaded.
- Composition, references and instancing delegated to OpenUSD. Render/Proxy
  purpose toggle, tree (up to 10,000 prims), selection highlight, double-click
  on a prim to frame, frame-all button, basic timecode scrubber.
- Materials (USD scene material), Clay (scene materials off), Wireframe.
  Default headlight; optional scene lights. Full MaterialX, texture/color
  fidelity, shadow quality and external renderer support still need validation.
- Re-render on input or Hydra convergence, rather than a continuous idle loop.
- ESC closes via normal window close; Ctrl+O opens a file; F frames selection
  or scene. Native file dialog Escape still cancels.
- Slow storage open is off the GUI thread; Hydra may still do texture I/O on
  the rendering path. If an open is ongoing, close waits for it to finish;
  cancellation and bounded NAS worker termination are future work.

## Navigation
Choose a profile from the toolbar dropdown; Maya is the default. The choice
is saved next to the app, not in Windows registry. These are familiar camera
bindings, not complete emulations of each DCC.

| Profile | Orbit | Pan | Dolly |
|---|---|---|---|
| Maya | Alt + LMB | Alt + MMB | Alt + RMB |
| 3ds Max | Alt + MMB | MMB | Wheel |
| Blender | MMB | Shift + MMB | Ctrl + MMB |
| Houdini | Space/Alt + LMB | Space/Alt + MMB | Space/Alt + RMB |

Wheel zoom is available in all profiles. In every profile, hold **RMB without
modifiers** to enter game-style fly mode, move mouse to look around, and use
W/A/S/D to move relative to the camera. Q/E move down/up, Shift accelerates.
Release RMB to return; focus loss clears keys and mouse capture.
Modifiers for the selected DCC profile take precedence over free-look.

## Windows development build
Target Visual Studio 2022 x64, CMake 3.24+, Qt 6.8+ MSVC x64 and an OpenUSD
25.11 C++ installation with imaging (Storm/OpenGL, plugin resources) enabled.
The OpenUSD/Qt dependencies need compatible MSVC runtime builds.
OpenGL 4.5-capable GPU driver required. This is intentionally a separate
executable from Photo Lite Fast; no Photo Lite Fast code or dependencies changed.

Install Qt's MSVC x64 SDK, and build OpenUSD following its official build
instructions (imaging enabled; usdview/Python not required for this C++ app).
Then run from an x64 Visual Studio Developer PowerShell:
```powershell
./scripts/build-windows.ps1 -UsdRoot C:/sdk/usd -QtRoot C:/Qt/6.8.3/msvc2022_64
./build-win64/Release/3DLiteFast.exe ./examples/studio.usda
```
Add `-Package` to stage an experimental portable directory in dist;
dependency bundling and notices must be validated before shipping. For a
developer build, ensure the USD runtime DLLs and Qt DLLs are on PATH.

Official dependency documentation:
- https://openusd.org/release/intro.html
- https://github.com/PixarAnimationStudios/OpenUSD
- https://doc.qt.io/qt-6/qopenglwidget.html

## Tests
```sh
g++ -std=c++17 -Wall -Wextra -pedantic tests/navigation_test.cpp -o navigation_test
./navigation_test
# or: cmake -S . -B build -DLITE_CORE_ONLY=ON ; cmake --build build ; ctest --test-dir build
```

Manual Windows acceptance: open studio.usda, inspect all three draw modes,
test all profiles and RMB+WASD, open payload.usda before/after Load payloads,
drag/drop a referenced USD asset, test USDC and USDZ, test 4K monitor and
an unavailable NAS, verify frame/resize, no idle redraw, close/reopen and
portable preference. Benchmark open time (first frame, not merely UI paint),
RSS and GPU memory against usdview on real multi-layer scenes. Ensure stale
jobs cannot replace newer requests.

## Roadmap
1. Windows graphics compile and GPU smoke tests on real USD assets; add real
   USDZ/USDC/texture/variant/payload fixtures, error reporting, license audit.
2. Variant selector, per-payload loading, material/texture inspection, HDRI
   lighting and ACES/OCIO, camera views, LOD/limits, NAS cancellation.
3. OBJ, GLB/glTF and Alembic/FBX via independent tested importers or USD
   file-format plugins; no claimed support until validated.
4. Installer-free release with self-update and standalone process integration
   with VFX Explorer. Maintain independent repo, exe and settings.

Not a modeling tool; original USD files are never written by the viewer.

### Automated Windows development preview

The Windows workflow uses the conda-forge OpenUSD 25.11 C++ SDK and a compatible
Qt6 build to avoid recompiling the entire SDK for every iteration. It builds,
runs camera tests, generates USD fixtures, and exercises the native loader
with an isolated PATH before creating an experimental ZIP artifact. The initial
bundle is deliberately not size-optimized. Its graphics still need GPU testing;
it is not a stable release or a certification of PBR/MaterialX rendering.
