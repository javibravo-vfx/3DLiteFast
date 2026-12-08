// Puente con la app de escritorio (Tauri). En el navegador no hace nada: available = false.
// En la app, los archivos se abren por ruta (argumento de línea de comandos, soltar en la ventana, Open): el lado
// Rust lista el archivo y lo que tiene al lado (texturas, .mtl, .bin), y la app los lee del disco por el protocolo
// asset, sin copiarlos a memoria salvo el modelo principal.
const T = window.__TAURI__;

export const desktop = {
  available: !!T,
  async init({ open, toast }) {
    if (!T) return;
    const { invoke, convertFileSrc } = T.core;
    this._invoke = invoke; this._src = convertFileSrc;
    // soltar archivos o carpetas en la ventana: llegan rutas
    T.event.listen('tauri://drag-drop', async (ev) => {
      const paths = ev.payload?.paths || [];
      if (paths.length) open(await this.entries(paths));
    });
    T.event.listen('tauri://drag-enter', () => { document.getElementById('drop').hidden = false; });
    T.event.listen('tauri://drag-leave', () => { document.getElementById('drop').hidden = true; });
    T.event.listen('tauri://drag-drop', () => { document.getElementById('drop').hidden = true; });
    // otra instancia abierta con un archivo (VFX Explorer, Abrir con): lo abre esta ventana
    T.event.listen('open-paths', async (ev) => { if (ev.payload?.length) open(await this.entries(ev.payload)); });
    const args = await invoke('launch_paths');
    if (args.length) open(await this.entries(args));
  },
  // rutas → entradas { name, path, size, url, primary }
  async entries(paths) {
    const list = await this._invoke('list_files', { paths });
    return list.map(f => ({ name: f.name, path: f.path, size: f.size, primary: f.primary, url: this._src(f.path) }));
  },
  async pickFiles() {
    if (!T) return null;
    return this._invoke('pick_files');
  },
  setTitle(t) { if (T) T.window.getCurrentWindow().setTitle(t).catch(() => {}); },
  close() { if (T) T.window.getCurrentWindow().close(); },
};

// ---------- actualizaciones (sólo en la app de escritorio) ----------
desktop.info = async function () { return T ? T.core.invoke('app_info') : null; };
desktop.checkUpdate = async function () { return T.core.invoke('check_update'); };
desktop.applyUpdate = async function (offer, onProgress) {
  const un = await T.event.listen('update-progress', (ev) => onProgress?.(ev.payload[0], ev.payload[1]));
  try { await T.core.invoke('apply_update', { url: offer.url, size: offer.size, digest: offer.digest ?? null }); }
  finally { un(); }
};
desktop.saveFile = async function (blob, name) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return T.core.invoke('save_file', bytes, { headers: { 'x-name': encodeURIComponent(name) } });
};
// la captura rápida, sin diálogo: devuelve dónde quedó
desktop.saveAuto = async function (blob, name, dir) {
  const bytes = new Uint8Array(await blob.arrayBuffer()), headers = { 'x-name': encodeURIComponent(name) };
  if (dir) headers['x-dir'] = encodeURIComponent(dir);
  return T.core.invoke('save_auto', bytes, { headers });
};
desktop.pickFolder = () => T.core.invoke('pick_folder');
desktop.snapDefault = () => T.core.invoke('snap_default');
// el HDRI de 4K de Poly Haven: lo baja una vez a la caché y devuelve su URL (asset)
desktop.hdri4k = async function (slug, size, onProgress) {
  const un = await T.event.listen('hdri-progress', (ev) => { if (ev.payload[0] === slug) onProgress?.(ev.payload[1], ev.payload[2]); });
  try { return T.core.convertFileSrc(await T.core.invoke('hdri_4k', { slug, size })); }
  finally { un(); }
};
desktop.toggleFullscreen = async function () {
  const w = T.window.getCurrentWindow();
  await w.setFullscreen(!(await w.isFullscreen()));
};
