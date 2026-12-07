// 3D Lite Fast: app de escritorio. La ventana es la app web de ../web; este lado sólo le pasa rutas:
// las del argumento de línea de comandos (VFX Explorer, Abrir con), las del diálogo Open y la lista de archivos que
// hay al lado del modelo (texturas, .mtl, .bin). La app los lee del disco por el protocolo asset. Nunca escribe.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri_plugin_dialog::DialogExt;

#[derive(Serialize)]
struct FileEntry {
    name: String,
    path: String,
    size: u64,
    primary: bool,
}

struct LaunchPaths(Mutex<Vec<String>>);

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
    let args: Vec<String> = std::env::args()
        .skip(1)
        .filter(|a| !a.starts_with("--"))
        .filter(|a| Path::new(a).exists())
        .collect();
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(LaunchPaths(Mutex::new(args)))
        .invoke_handler(tauri::generate_handler![launch_paths, list_files, pick_files])
        .run(tauri::generate_context!())
        .expect("error while running 3D Lite Fast");
}
