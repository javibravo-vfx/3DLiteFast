// 3D Lite Fast: app de escritorio. La ventana es la app web de ../web; este lado sólo le pasa rutas:
// las del argumento de línea de comandos (VFX Explorer, Abrir con), las del diálogo Open y la lista de archivos que
// hay al lado del modelo (texturas, .mtl, .bin). La app los lee del disco por el protocolo asset. Nunca escribe.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod hdri;
mod update;

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::Manager;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
struct FileEntry {
    name: String,
    path: String,
    size: u64,
    primary: bool,
}

struct LaunchPaths(Mutex<Vec<String>>);
// --pretend-version X: la app se cree esa versión, para probar el auto update con un release que ya existe
struct Pretend(Option<String>);

// lo que puede acompañar a un modelo
const SIDE_EXT: &[&str] = &[
    "mtl", "bin", "png", "jpg", "jpeg", "tga", "tif", "tiff", "webp", "bmp", "gif", "exr", "hdr", "ktx2", "dds",
];
const MAX_SIDE: usize = 3000;
const MAX_DIR: usize = 6000;

fn ext_of(p: &Path) -> String {
    p.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default()
}

fn entry(p: &Path, primary: bool) -> Option<FileEntry> {
    let md = std::fs::metadata(p).ok()?;
    if !md.is_file() {
        return None;
    }
    Some(FileEntry {
        name: p.file_name()?.to_string_lossy().into_owned(),
        path: p.to_string_lossy().into_owned(),
        size: md.len(),
        primary,
    })
}

// recorre una carpeta hasta `depth` niveles; `side_only` deja sólo texturas y compañeros
fn walk(dir: &Path, depth: u32, side_only: bool, skip: &Path, out: &mut Vec<FileEntry>, limit: usize) {
    let Ok(rd) = std::fs::read_dir(dir) else { return };
    let mut subdirs: Vec<PathBuf> = Vec::new();
    for e in rd.flatten() {
        if out.len() >= limit {
            return;
        }
        let p = e.path();
        let Ok(ft) = e.file_type() else { continue };
        if ft.is_dir() {
            let n = e.file_name().to_string_lossy().to_lowercase();
            if !n.starts_with('.') && n != "__macosx" {
                subdirs.push(p);
            }
        } else if p != skip && (!side_only || SIDE_EXT.contains(&ext_of(&p).as_str())) {
            // lo que sale de una carpeta o de al lado del modelo no lo eligió la persona: primary = false
            if let Some(f) = entry(&p, false) {
                out.push(f);
            }
        }
    }
    if depth > 0 {
        for d in subdirs {
            walk(&d, depth - 1, side_only, skip, out, limit);
        }
    }
}

#[tauri::command]
fn launch_paths(state: tauri::State<LaunchPaths>) -> Vec<String> {
    std::mem::take(&mut *state.0.lock().unwrap())
}

// Rutas abiertas → el archivo (primary) y lo que tiene al lado; una carpeta → todo lo que tiene adentro
#[tauri::command]
async fn list_files(paths: Vec<String>) -> Vec<FileEntry> {
    let mut out = Vec::new();
    for s in &paths {
        let p = Path::new(s);
        if p.is_dir() {
            walk(p, 4, false, Path::new(""), &mut out, MAX_DIR);
        } else if let Some(f) = entry(p, true) {
            out.push(f);
        }
    }
    // texturas al lado de cada archivo abierto (y en textures/, maps/, … dos niveles abajo)
    let mut dirs: Vec<PathBuf> = paths
        .iter()
        .map(PathBuf::from)
        .filter(|p| p.is_file())
        .filter_map(|p| p.parent().map(|d| d.to_path_buf()))
        .collect();
    dirs.dedup();
    for d in dirs {
        let mut side = Vec::new();
        walk(&d, 2, true, Path::new(""), &mut side, MAX_SIDE);
        for f in side {
            if !out.iter().any(|o| o.path == f.path) {
                out.push(f);
            }
        }
    }
    out
}

#[derive(Serialize)]
struct AppInfo {
    version: String,
    desktop: bool,
}

#[tauri::command]
fn app_info(pretend: tauri::State<Pretend>) -> AppInfo {
    AppInfo { version: pretend.0.clone().unwrap_or_else(|| env!("CARGO_PKG_VERSION").into()), desktop: true }
}

#[tauri::command]
async fn check_update(pretend: tauri::State<'_, Pretend>) -> Result<Option<update::Offer>, String> {
    let current = pretend.0.clone().unwrap_or_else(|| env!("CARGO_PKG_VERSION").into());
    tauri::async_runtime::spawn_blocking(move || update::check(&current)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn hdri_4k(app: tauri::AppHandle, slug: String, size: u64) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || hdri::fetch(&app, &slug, size)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn apply_update(app: tauri::AppHandle, url: String, size: u64, digest: Option<String>) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || update::apply(&app, &url, size, digest)).await.map_err(|e| e.to_string())?
}

fn pct_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            if let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16) {
                out.push(v);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

// Playblast y stills: pregunta dónde guardarlo y lo escribe (el cuerpo de la llamada son los bytes, el nombre va en
// el encabezado x-name). Lo único que escribe la app, y sólo donde la persona elige.
#[tauri::command]
async fn save_file(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(pct_decode)
        .unwrap_or_else(|| "3DLiteFast.bin".into());
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Nothing to save".into()) };
    let bytes = bytes.clone();
    let ext = Path::new(&name).extension().map(|e| e.to_string_lossy().into_owned()).unwrap_or_default();
    let path = tauri::async_runtime::spawn_blocking(move || {
        let mut d = app.dialog().file().set_title("Save").set_file_name(&name);
        if !ext.is_empty() {
            d = d.add_filter(ext.to_uppercase(), &[ext.as_str()]);
        }
        d.blocking_save_file()
    })
    .await
    .map_err(|e| e.to_string())?;
    let Some(fp) = path else { return Ok("not saved".into()) };
    let p = fp.into_path().map_err(|e| e.to_string())?;
    std::fs::write(&p, &bytes).map_err(|e| format!("Could not save: {e}"))?;
    Ok(format!("saved to {}", p.to_string_lossy()))
}

// la captura rápida: sin preguntar, a Imágenes\3D Lite Fast (el nombre lo arma la app, con fecha y hora)
#[tauri::command]
async fn save_auto(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let name = request
        .headers()
        .get("x-name")
        .and_then(|v| v.to_str().ok())
        .map(pct_decode)
        .unwrap_or_else(|| "3DLiteFast.png".into());
    let name = Path::new(&name).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| "3DLiteFast.png".into());
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("Nothing to save".into()) };
    // la carpeta elegida en el engranaje; si no hay (o ya no existe), Imágenes\3D Lite Fast
    let chosen = request.headers().get("x-dir").and_then(|v| v.to_str().ok()).map(pct_decode).map(PathBuf::from).filter(|p| p.is_dir());
    let dir = match chosen {
        Some(d) => d,
        None => default_snap_dir(&app)?,
    };
    std::fs::create_dir_all(&dir).map_err(|e| format!("Could not create {}: {e}", dir.to_string_lossy()))?;
    let p = dir.join(name);
    std::fs::write(&p, bytes).map_err(|e| format!("Could not save: {e}"))?;
    Ok(p.to_string_lossy().into_owned())
}

fn default_snap_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().picture_dir().or_else(|_| app.path().home_dir()).map_err(|e| e.to_string())?.join("3D Lite Fast"))
}

#[tauri::command]
fn snap_default(app: tauri::AppHandle) -> Result<String, String> {
    Ok(default_snap_dir(&app)?.to_string_lossy().into_owned())
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Option<String> {
    let f = tauri::async_runtime::spawn_blocking(move || app.dialog().file().set_title("Snapshots folder").blocking_pick_folder()).await.ok()??;
    f.into_path().ok().map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
async fn pick_files(app: tauri::AppHandle) -> Vec<String> {
    app.dialog()
        .file()
        .set_title("Open a 3D model")
        .add_filter(
            "3D models",
            &["obj", "fbx", "glb", "gltf", "usd", "usda", "usdc", "usdz", "abc", "ply", "stl", "zip"],
        )
        .add_filter("All files", &["*"])
        .blocking_pick_files()
        .unwrap_or_default()
        .into_iter()
        .filter_map(|f| f.into_path().ok())
        .map(|p| p.to_string_lossy().into_owned())
        .collect()
}

fn main() {
    let all: Vec<String> = std::env::args().skip(1).collect();
    let pretend = all.iter().position(|a| a == "--pretend-version").and_then(|i| all.get(i + 1)).cloned();
    let args: Vec<String> = all
        .iter()
        .filter(|a| !a.starts_with("--") && Some(*a) != pretend.as_ref())
        .filter(|a| Path::new(a).exists())
        .cloned()
        .collect();
    update::cleanup();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(LaunchPaths(Mutex::new(args)))
        .manage(Pretend(pretend))
        .invoke_handler(tauri::generate_handler![launch_paths, list_files, pick_files, app_info, check_update, apply_update, save_file, save_auto, snap_default, pick_folder, hdri_4k])
        .run(tauri::generate_context!())
        .expect("error while running 3D Lite Fast");
}
