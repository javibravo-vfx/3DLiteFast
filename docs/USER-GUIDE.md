# 3D Lite Fast — User guide

[Back to README](../README.md)

Fast, read-only 3D model viewer · Windows (portable exe) and any browser

Companion to Photo Lite Fast and VFX Explorer: double-click or drop a model and it is on screen, lit by an HDRI, in about the time it takes to read the file. It never writes the files it opens.

It is a web app (three.js r187, no build step, everything in `web/`) inside a small native window (Tauri 2, `src-tauri/`), the same engine and look as 3D Camera Pin, with **the Lookdev of 3D Camera Pin built in** (the Turntable mode).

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

## Layout
- **Top bar**, like Photo Lite Fast: Open (folder icon), the name of the file, Still, the panel, the ⚙ menu (version, Check for updates, update every day, Max quality, Grid, Panel, Reset all settings) and full screen (F11).
- **Bar above the view**, like the Lookdev of 3D Camera Pin: **Turntable**, **Photogrammetry**, the shading (**Lit · Flat · Clay · Wire · UV**), the **HDRI** (or Physical sky), the engine (**Raster · Path trace**) and the **Viewer**; below, the **background** (HDRI / sky, Gradient or Color, with its swatch), the pills that turn on and off what is in the panel (Grid, Shadow, Ground, **2-sided**, Max quality or Denoise; in Turntable also Refs, Burn-in and Logo), the **Exposure** slider (double click: 0), **Gamma** (the Viewer's, like Nuke's, on what goes to the screen; double click: 1), with the Physical sky the **Time** of day, in Photogrammetry the **Textures** exposure, and Reset; in Turntable, LENS, FILM, HEIGHT, ZOOM and **SPEED** (°/frame).
- **Photogrammetry**: one click to Flat (the HDRI and the lights don't touch the model), black background, no shadow catcher and the Viewer in sRGB, so the scan shows its textures as they are; **Textures** raises or lowers the exposure of all of them together (the background stays). Click again: everything goes back to how it was.
- **2-sided** (off by default): shows the inside faces of the objects; off, you see only the outside of the faces, and through open meshes.
- **Hide**: select an object and press **H**; an orange notice at the bottom left counts the hidden objects, click it (or **Alt+H**) to show them all. The eye in Scene does the same.
- **Time of day** (Physical sky): the sun rises at 6, is highest at noon and sets at 18, turning 15° an hour; Sun direction and height in Environment follow it.
- **Bar below the view**: triangles, meshes and time to open, the hint of the tool, the state of Max quality / Path trace and **NAV** (the mouse style).
- **Snapshot** (the camera with the arrow in the top bar, Ctrl+Shift+S): saves the view exactly as you see it, without asking, to *Pictures\3D Lite Fast* or the folder you choose in the gear menu (model name, date and time). **Still** renders it at full quality and asks where to save. **Reset** (over the view, it asks first; also *Reset all settings* in the gear menu): the whole app back to how it opens the first time (HDRI, options, lights, turntable, burn-in, logo, hidden objects); the open model stays.
- **Remember settings** (gear menu, off by default): on, the app keeps everything while you work and when you close it, and opens like that; off, it opens like the first time every time. The update options, the Snapshots folder, 4K HDRIs and NAV are always kept.
- **Drop a new model** on the window: it replaces the one you have and nothing else changes, not even the camera (F frames it).
- **Tools on the left** and **panel on the right**, like 3D Camera Pin. The app starts on a black background (Environment › Background).
- **Icon**: the light blue wire cube with one edge in yellow, like the other logos of the suite.

## Viewer
- **Lit / Flat / Clay / Wire / UV** (1–5). **Flat** is unlit, like 3D Camera Pin: the texture or the vertex colors as they are, for scans; the Viewer and the exposure still apply. UV is a lettered checker to read UV layouts.
- **Color like the Lookdev of 3D Camera Pin**: Raster works in ACEScg and Path trace in linear Rec.709; the **View** (ACES 1.0 · Rec.709 or sRGB, Rec.709, sRGB, Raw) takes it to the screen; **EV** before it. **Max quality**: while the view is still it averages renders with the camera moved less than a pixel.
- **Engine**: **Raster** or **Path trace** (three-gpu-pathtracer: light that really bounces and real shadows, filling in while the view is still; the BVH is built in another thread). The ⌫ button frees its scene from the GPU.
- **Environment**: an **HDRI** (the 18 Poly Haven HDRIs of 3D Camera Pin, or yours: `.exr` / `.hdr`, Linear sRGB or ACEScg) or a **Physical sky** (Preetham) with its **sun** and its shadow, both in the dropdown over the view. The app carries the HDRIs small (1024 × 512) so the light is there at once; the first time you pick one it downloads its **4K** original from Poly Haven (about 25 MB) for a sharp background and keeps it in the cache (gear menu: *4K HDRIs*). Rotation, intensity, background (gradient, the HDRI / sky, or a color), blur.
- **Lights**: area, spot, point or directional, as many as you want: color, intensity, exposure, direction, height, distance, size (bigger is softer), cone and penumbra, shadows. The **Light** tool (L) places them **by highlight** (click on the model where the highlight should be; Shift + click adds one) **Move** (drag to turn the light around the model, Shift: distance) or the **Gizmo**, like in a 3D app: drag an arrow to move the selected light along X, Y or Z, or the square to move it on the screen (Shift: fine); its axes are **L**ocal (of the light, Z towards the model), **W**orld or **S**creen. Placed with the mouse, a light stays above the model's floor (in the panel, Height is free). Area lights cast shadows on the model itself and on the floor (Raster: a soft shadow map from where the light is).
- **Tools on the left** (like 3D Camera Pin): **Navigate** (N), **Measure** (M: two clicks on the model, in m and cm), **Light** (L), **Pixel analyzer** (I, like Nuke's: hover to read a pixel, drag a box for its average, min and max, in ACEScg, linear Rec.709 or display values), **Reset view**.
- **Model**: up axis (auto, Y, Z, −Z, X), **rotate** (any angle, e.g. to start the turntable there), **file units** (auto by size: cm or mm models become meters), on the ground and centred (or where it is in the file), offset, **shadow catcher** (a contact shadow in Raster plus the shadows of the lights; an 18% grey floor in Path trace).
- **Scene tree** with show / hide per node, click to select (also in the view), double click or **F** to frame. **Info**: size, time to open (to the first drawn frame), meshes, triangles, vertices, materials, textures found and missing, dimensions in meters, units, up axis, and the selected object.
- **Timeline** for animated files (Alembic, FBX, glTF): play / pause (Space), arrows step frames, scrub.
- **Still** saves the view as a PNG with the quality of the engine.
- Renders only when something changes: no GPU use while idle.

## Turntable (T)
The **Turntable** pill (first above the view) turns the view into the Lookdev of 3D Camera Pin (the Lookdev Rig of the 3ds Max toolbar):
- A **16:9 frame** and the **turntable camera**: first the camera and the light orbit the model together, then the light alone turns 360°. How long each turn lasts comes from its **speed** in degrees per frame: **SPEED** on the bar for the camera (3°/frame = 120 frames, the default; 1.5 = 240), and both speeds in the panel. **LENS, FILM, HEIGHT, ZOOM, TARGET** (where the camera looks, up or down from the centre of the model, in meters; left and right in the panel), **ANGLE** (the start angle: where the camera, the light and the environment are when the model stands still, as if you turned the model) on the bar (numbers that drag sideways), film back presets, direction. Navigating leaves it (a free camera: the frame turns blue); **Back to camera** (F) returns, or **Use this view** (Shift+F) makes the camera you moved the turntable's master view (start angle, height, zoom and target; the lens stays).
- **References**: chrome ball, 18% grey ball and ColorChecker fixed in the lower right corner (Refs).
- **Burn-in** like VFX Shooting Sup (project, asset, the **stage**: LOOKDEV, MODELING, TEXTURING, LIGHTING, COMP… from a list or your own, HDRI, rotation, EV, lens, film, view, engine, frame, pass, date, artist), previewed on the view, with the **logo**: the 3D Lite Fast icon by default, or yours (circle mask, position, size).
- **Still PNG** and **Playblast** go through the same Viewer as the view: exposure, gamma, Viewer, Photogrammetry textures, all included.
- **Still PNG** and **Playblast** to MP4 (1080p, UHD or 720p; H.264, or VP9 where there is no H.264), with the engine of the view (Raster with Max quality, or Path trace with a quality preset). The desktop app asks where to save; the browser saves to Downloads.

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
3. Open the next / previous model in the folder.
4. Option B: a native C++ build (Filament + ufbx + Alembic) for very heavy scenes.

The previous attempt (Qt + OpenUSD/Hydra, C++) is in the git history before v0.2.0.

## Licenses
Third-party code and assets: [web/THIRD_PARTY_LICENSES.md](../web/THIRD_PARTY_LICENSES.md).
