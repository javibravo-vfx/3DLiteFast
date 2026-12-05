# 3D Lite Fast
> 0.2.1 preview · Windows x64 · standalone companion to Photo Lite Fast

A read-only, portable 3D asset viewer. Download the preview ZIP and extract
its single `3DLiteFast` folder. Run `3DLiteFast.exe`. No installation.

## Preview 0.2
This experimental branch replaces the synchronous Hydra first-render path
with a small OpenGL 3.3 geometry renderer. File reading, composition, mesh
extraction and import run in an isolated child process; opening a new file
or closing the window can terminate a stuck file loader. Geometry is transferred
via a temporary local file and decoded off the GUI thread. GPU upload is chunked.
The previous scene stays visible while opening. Diagnostic steps are recorded
in `3DLiteFast.log` beside the EXE.

| Format | Preview support |
|---|---|
| USD, USDA, USDC, USDZ | OpenUSD composition, mesh and basic analytic shapes, transforms, display color, deferred payloads; time sample scrub |
| OBJ | Assimp triangulated mesh, transforms and material base/diffuse color |
| GLB / glTF | Assimp static geometry and base colors |
| ABC | Alembic Ogawa polygon meshes and transforms at the first sample |

Fast shaded, clay and wireframe modes. This is a geometry preview, not a full
PBR/texture, MaterialX, Hydra, or animation renderer. USD n-gons use fan
triangulation; subdivision, point instancers, skinned animation and curves are
not implemented. ABC HDF5 archives and SubD are not supported. Preview has a
2 million triangle cap and displays an explicit limit warning. USD per-frame
scrubbing reloads the selected sample; no real-time animation guarantee.

UI follows Photo Lite Fast's compact dark toolbar, prominent viewport,
bottom metadata and Fit controls. Hierarchy is hidden by default.
The wait screen uses a plain dark background and centered opening hint; the OpenGL context is deferred until geometry is shown. Header and footer are fixed-height. The Windows executable and window use an original cyan wire cube icon.
Navigation choice and window geometry are stored beside the EXE in an INI.
Ctrl+O opens, F/H fits, F11 toggles fullscreen, Esc closes.
Maya default; 3ds Max, Blender and Houdini profiles plus RMB + WASD,
Q down / E up and Shift acceleration.

## Dependencies and build
C++17, Qt6, OpenUSD 25.11, Assimp, Alembic 1.8.12 (Ogawa), Imath.
The Windows preview workflow installs the SDK with conda-forge, builds Alembic
from the pinned source tag and compiles the viewer natively. It generates
independent sample OBJ/GLB/ABC and USD variants, verifies the native loader
with a restricted PATH and publishes the portable preview artifact.
The rendering path requires a real GPU with an OpenGL 3.3 driver; headless
loader tests do not prove GPU rendering or visual fidelity.

## Developer test
```sh
g++ -std=c++17 -Wall -Wextra -pedantic tests/navigation_test.cpp -o navigation_test
./navigation_test
```

Manual acceptance: open `examples/studio.usda`, verify geometry and all three
shading modes, all profiles, RMB+WASD, payload toggle, ESC during a stuck NAS
open, rapid file switches, fullscreen, resize and viewport responsiveness.
Benchmark first visible geometry and peak RAM/VRAM using real production files.
