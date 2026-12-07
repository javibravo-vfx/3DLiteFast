// HDRIs de 4K para el fondo: la app trae los 18 de Poly Haven chicos (1024 × 512, para la luz) y la primera vez que se
// elige uno baja el original de 4K (.hdr) de Poly Haven a la caché (%LOCALAPPDATA%\…\hdri). Después sale de ahí.
use std::fs;
use std::io::{Read, Write};
use std::time::Duration;
use tauri::{Emitter, Manager};

const MAX: u64 = 64 << 20;

pub fn fetch(app: &tauri::AppHandle, slug: &str, size: u64) -> Result<String, String> {
    if slug.is_empty() || slug.len() > 64 || !slug.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_') {
        return Err("Bad HDRI name".into());
    }
    if size == 0 || size > MAX {
        return Err("Unexpected HDRI size".into());
    }
    let dir = app.path().app_local_data_dir().map_err(|e| e.to_string())?.join("hdri");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = dir.join(format!("{slug}_4k.hdr"));
    if fs::metadata(&file).map(|m| m.len() == size).unwrap_or(false) {
        return Ok(file.to_string_lossy().into());
    }
    let part = dir.join(format!("{slug}_4k.hdr.part"));
    let url = format!("https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/4k/{slug}_4k.hdr");
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout_read(Duration::from_secs(30))
        .user_agent(concat!("3DLiteFast/", env!("CARGO_PKG_VERSION")))
        .build();
    let res = agent.get(&url).call().map_err(|e| format!("Download failed: {e}"))?;
    let mut reader = res.into_reader().take(MAX + 1);
    let mut out = fs::File::create(&part).map_err(|e| e.to_string())?;
    let (mut got, mut buf, mut last) = (0u64, vec![0u8; 1 << 16], 0u64);
    loop {
        let n = match reader.read(&mut buf) {
            Ok(n) => n,
            Err(e) => {
                drop(out);
                let _ = fs::remove_file(&part);
                return Err(format!("Download interrupted: {e}"));
            }
        };
        if n == 0 {
            break;
        }
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        got += n as u64;
        if got - last > 512 << 10 {
            last = got;
            let _ = app.emit("hdri-progress", (slug, got, size));
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    drop(out);
    if got != size {
        let _ = fs::remove_file(&part);
        return Err(format!("Download incomplete ({got} of {size} bytes)"));
    }
    fs::rename(&part, &file).map_err(|e| e.to_string())?;
    Ok(file.to_string_lossy().into())
}
