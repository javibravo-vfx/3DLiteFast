# 3D Lite Fast
> v0.3.0 · fast, read-only 3D model viewer · Windows (portable exe) and any browser

Companion to Photo Lite Fast and VFX Explorer: double-click or drop a model and it is on screen, lit by an HDRI, in about the time it takes to read the file. It never writes the files it opens.

It is a web app (three.js r187, no build step, everything in `web/`) inside a small native window (Tauri 2, `src-tauri/`), the same engine and look as 3D Camera Pin.

## Formats
| Format | Notes |
|---|---|
| **OBJ** + MTL + textures | Read in a worker by streaming (no freeze, progress bar, hundreds of MB). Materials per `usemtl`, vertex colors. |
| **FBX** | Binary and ASCII, embedded or external textures, animation (first/longest take on the timeline). |
| **GLB / glTF** | Draco and Meshopt, animation. |
| **USD / USDA / USDC / USDZ** | three.js USD loader: geometry, transforms, UsdPreviewSurface materials and textures. No layer composition, variants or payloads: for production stages use usdview / Houdini. |
| **Alembic (.abc)** | Ogawa, with animation: transforms and deforming meshes (vertex animation on the GPU), on the timeline. Points too. |
| **PLY / STL** | Meshes, vertex colors; a PLY without faces is shown as a point cloud. |
| **ZIP** | A model with its textures as downloaded (Sketchfab etc.). |
| **EXR / HDR** dropped alone | Becomes the environment light. |

### Model and textures together (as in 3D Camera Pin)
Drop or select **the model and its images at the same time** (or its folder, or its ZIP):
- Each texture the model asks for is found by **file name**; if it is not there, one with the same name and another extension (`wood.tga` → `wood.png`); if not, the only image that came, or the one named like the model or its `.mtl`.
- Images that **no material asked for** (an OBJ without MTL, an STL, a model without textures) go on the whole model as its color.
- **Drop an image alone** on an open model to put it on: on the **selected object** if something is selected, otherwise on the whole model. Also **Apply texture…** in the Info panel.
- PNG, JPG, WebP, BMP, GIF, **TGA** and **TIFF**. An image bigger than the GPU takes (16384 px on an RTX 4090) is reduced, with a note.

Textures are found by **file name**: paths of another machine (`C:\Users\someone\textures\wood.png`) resolve to the file next to the model or in a subfolder (`textures/`, `maps/`…). In the desktop app this happens by itself when you open just the model; in the browser drop the folder, the ZIP or the files together.

## Viewer
- **Lit / Clay / Wire / UV** (1–4). UV is a lettered checker to read UV layouts and texel density.
- **HDRI**: built-in Studio (instant) or one of 8 small Poly Haven HDRIs (CC0, the set of 3D Camera Pin), or your own `.exr` / `.hdr` (drop it). Rotation and exposure (EV) drag sideways like the numbers of 3D Camera Pin; double click resets.
- **Background**: gradient, the HDRI (blurred), grey 18 % or black. **View**: ACES, AgX, Neutral or Raw.
- **Grid** sized to the model in round steps of its units, **contact shadow**, **On ground** (centred on the floor; off: where it is in the file), **Up axis** auto / Y / Z (OBJ / PLY / STL from a Z-up program are detected).
- **Scene tree** with show / hide per node, click to select (also in the viewport), double click or **F** to frame. **Info**: size, time to open (to the first drawn frame), meshes, triangles, vertices, materials, textures found and missing, dimensions, and the selected object.
- **Timeline** for animated files: play / pause (Space), arrows step frames, scrub.
- Renders only when something changes: no GPU use while idle.

## Navigation
Profile from the toolbar (saved). Familiar camera bindings, not full emulations of each DCC.

| Profile | Orbit | Pan | Dolly |
|---|---|---|---|
| Maya | Alt + LMB | Alt + MMB | Alt + RMB |
| 3ds Max | Alt + MMB | MMB | Wheel |
| Blender | MMB | Shift + MMB | Ctrl + MMB |
| Houdini | Space/Alt + LMB | Space/Alt + MMB | Space/Alt + RMB |

Wheel zooms in every profile. **Hold RMB** (no modifiers) to fly: move the mouse to look, **W/A/S/D** to move, **Q/E** down / up, **Shift** faster. **F** frames the selection or everything, **A** everything, **Esc** deselects (and closes the desktop app when nothing is selected), **Ctrl+O** opens, **P** hides the panel.

## Desktop app (Windows)
`3DLiteFast.exe model.obj` opens the file (that is how VFX Explorer or "Open with" call it); dropping files or folders on the window works too. Portable: no installer, no registry. It uses the WebView2 runtime that comes with Windows 11 (on a machine without it, install the Evergreen runtime from Microsoft once). Viewer settings are kept by WebView2 in the user profile.

**Updates**: like VFX Explorer, once a day (10 s after opening, in the background) it asks GitHub for a newer release and shows **Update and restart**: it downloads the new `3DLiteFast.exe` next to the current one, checks its size and SHA-256, swaps them and reopens. **Later** skips that version; click the version number to check now; untick **Check every day** to stop. `3DLiteFast.exe --pretend-version 0.0.1` tries the flow with the current release.

**Build and release**: every push builds the exe on GitHub Actions (`.github/workflows/windows.yml`); on branches it stays as an artifact of the run. On `main`, after the tests and the build, the release of the version in `src-tauri/tauri.conf.json` is published if it does not exist yet (ZIP + exe, notes from the commits since the previous release). To release, raise the version.

Locally: Node 18+, Rust stable, then `npx @tauri-apps/cli@2 build --no-bundle` → `src-tauri/target/release/3DLiteFast.exe`. `npx @tauri-apps/cli@2 dev` would need a dev server; simpler to iterate in the browser (below).

## Browser
Serve `web/` over http (it uses ES modules and a worker). On Windows, without installing anything: **`3DLiteFast_web.bat`** (PowerShell serves `web/` on http://localhost:8660/ and opens the browser). Or `python -m http.server 8660 -d web`. Same viewer; models are read locally and never uploaded.

## Tests
`node --test tests/*.mjs` (navigation and camera math, the OBJ reader).

## Roadmap
1. Gaussian splats (.ply / .splat / .spz), like 3D Camera Pin.
2. Per-take selector for FBX / glTF, playback speed, cameras of the file.
3. Measure tool, turntable playblast, open the next / previous model in the folder.
4. Option B: a native C++ build (Filament + ufbx + Alembic) for very heavy scenes.

The previous attempt (Qt + OpenUSD/Hydra, C++) is in the git history before v0.2.0.

## Licenses
Third-party code and assets: [web/THIRD_PARTY_LICENSES.md](web/THIRD_PARTY_LICENSES.md).
