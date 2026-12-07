// Auto update portable, como VFX Explorer pero más simple: 3D Lite Fast es un solo exe.
//  1. check(): GitHub "releases/latest" (sin token) → la oferta, si hay una versión estable más nueva con el asset
//     3DLiteFast.exe.
//  2. apply(): baja el exe nuevo al lado del actual (3DLiteFast.exe.new), controla tamaño y SHA-256
//     (assets[].digest), renombra el que corre a 3DLiteFast.exe.old (Windows lo permite con el exe abierto), pone el
//     nuevo en su lugar y lo abre. Si algo falla antes de abrirlo, deja todo como estaba.
//  3. cleanup(): al arrancar, borra el .old que quedó de la actualización anterior.
// Nunca toca otra cosa que esos tres archivos.
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Read, Write};
use std::path::PathBuf;
use std::time::Duration;
use tauri::Emitter;

const API: &str = "https://api.github.com/repos/javibravo-vfx/3DLiteFast/releases/latest";
const ASSET: &str = "3DLiteFast.exe";
const ALLOWED: &[&str] = &["https://github.com/javibravo-vfx/3DLiteFast/releases/download/"];
const MAX_EXE: u64 = 200 << 20;

#[derive(Serialize, Clone)]
pub struct Offer {
    version: String,
    current: String,
    notes: String,
    url: String,
    size: u64,
    digest: Option<String>,
    published: String,
}

fn parse_ver(s: &str) -> Option<(u64, u64, u64)> {
    let s = s.trim().trim_start_matches('v');
    let core = s.split(['-', '+']).next()?;
    let p: Vec<u64> = core.split('.').map(|x| x.parse().ok()).collect::<Option<Vec<_>>>()?;
    match p.as_slice() {
        [a, b, c] => Some((*a, *b, *c)),
        [a, b] => Some((*a, *b, 0)),
        _ => None,
    }
}

fn agent() -> ureq::Agent {
    ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout_read(Duration::from_secs(30))
        .user_agent(concat!("3DLiteFast/", env!("CARGO_PKG_VERSION")))
        .build()
}

pub fn check(current: &str) -> Result<Option<Offer>, String> {
    let v: serde_json::Value = agent()
        .get(API)
        .set("Accept", "application/vnd.github+json")
        .call()
        .map_err(|e| format!("Cannot reach GitHub: {e}"))?
        .into_json()
        .map_err(|e| format!("Unexpected answer from GitHub: {e}"))?;
    if v["draft"].as_bool() == Some(true) || v["prerelease"].as_bool() == Some(true) {
        return Ok(None);
    }
    let tag = v["tag_name"].as_str().unwrap_or("");
    let (Some(new), Some(cur)) = (parse_ver(tag), parse_ver(current)) else { return Ok(None) };
    if new <= cur {
        return Ok(None);
    }
    let Some(asset) = v["assets"].as_array().and_then(|a| a.iter().find(|x| x["name"].as_str() == Some(ASSET))) else {
        return Ok(None);
    };
    let url = asset["browser_download_url"].as_str().unwrap_or("").to_string();
    if !ALLOWED.iter().any(|p| url.starts_with(p)) {
        return Err("The release asset is not on this repository".into());
    }
    Ok(Some(Offer {
        version: tag.trim_start_matches('v').to_string(),
        current: current.to_string(),
        notes: v["body"].as_str().unwrap_or("").to_string(),
        url,
        size: asset["size"].as_u64().unwrap_or(0),
        digest: asset["digest"].as_str().and_then(|d| d.strip_prefix("sha256:")).map(|d| d.to_lowercase()),
        published: v["published_at"].as_str().unwrap_or("").to_string(),
    }))
}

fn paths() -> Result<(PathBuf, PathBuf, PathBuf), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let name = exe.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_else(|| ASSET.into());
    let dir = exe.parent().ok_or("No folder for the exe")?.to_path_buf();
    Ok((exe.clone(), dir.join(format!("{name}.new")), dir.join(format!("{name}.old"))))
}

pub fn apply(app: &tauri::AppHandle, url: &str, size: u64, digest: Option<String>) -> Result<(), String> {
    if !ALLOWED.iter().any(|p| url.starts_with(p)) {
        return Err("Refusing to download from another place".into());
    }
    if size == 0 || size > MAX_EXE {
        return Err("Unexpected size for the new version".into());
    }
    let (exe, new, old) = paths()?;
    let res = agent().get(url).call().map_err(|e| format!("Download failed: {e}"))?;
    let mut reader = res.into_reader().take(MAX_EXE + 1);
    let mut out = fs::File::create(&new).map_err(|e| format!("Cannot write next to the exe ({e}). Is the folder read-only?"))?;
    let mut hash = Sha256::new();
    let (mut got, mut buf, mut last) = (0u64, vec![0u8; 1 << 16], 0u64);
    loop {
        let n = reader.read(&mut buf).map_err(|e| format!("Download interrupted: {e}"))?;
        if n == 0 {
            break;
        }
        hash.update(&buf[..n]);
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        got += n as u64;
        if got - last > 256 << 10 {
            last = got;
            let _ = app.emit("update-progress", (got, size));
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    let fail = |msg: String| {
        let _ = fs::remove_file(&new);
        Err(msg)
    };
    if got != size {
        return fail(format!("Download incomplete ({got} of {size} bytes)"));
    }
    if let Some(d) = digest {
        let h: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
        if h != d {
            return fail("The download does not match the release (SHA-256)".into());
        }
    }
    let _ = fs::remove_file(&old);
    if let Err(e) = fs::rename(&exe, &old) {
        return fail(format!("Cannot replace the exe: {e}"));
    }
    if let Err(e) = fs::rename(&new, &exe) {
        let _ = fs::rename(&old, &exe);
        return fail(format!("Cannot put the new exe in place: {e}"));
    }
    if let Err(e) = std::process::Command::new(&exe).spawn() {
        // la versión nueva no arranca: vuelve la anterior
        let _ = fs::rename(&exe, &new);
        let _ = fs::rename(&old, &exe);
        return fail(format!("The new version did not start: {e}"));
    }
    app.exit(0);
    Ok(())
}

// el .old de la actualización anterior: se borra unos segundos después de arrancar (la versión vieja ya cerró)
pub fn cleanup() {
    std::thread::spawn(|| {
        std::thread::sleep(Duration::from_secs(5));
        if let Ok((_, new, old)) = paths() {
            let _ = fs::remove_file(old);
            let _ = fs::remove_file(new);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::parse_ver;
    #[test]
    fn versions() {
        assert!(parse_ver("v0.3.0") > parse_ver("0.2.9"));
        assert!(parse_ver("v0.10.0") > parse_ver("v0.9.12"));
        assert_eq!(parse_ver("v1.2.3-beta"), Some((1, 2, 3)));
        assert_eq!(parse_ver("nightly"), None);
    }
}
