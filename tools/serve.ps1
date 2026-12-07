# Servidor estatico minimo para probar 3D Lite Fast en el navegador: PowerShell 5.1 + HttpListener (viene con
# Windows), sin Node ni Python. Sirve la carpeta web\ en http://localhost:<port>/. Uso: serve.ps1 [-Port 8660] [-Open]
param([int]$Port = 8660, [switch]$Open)
$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\web'))
$types = @{ '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8'
  '.json' = 'application/json'; '.md' = 'text/plain; charset=utf-8'; '.txt' = 'text/plain; charset=utf-8'; '.png' = 'image/png'
  '.wasm' = 'application/wasm'; '.ttf' = 'font/ttf'; '.exr' = 'image/x-exr' }
$url = "http://localhost:$Port/"
$listener = New-Object Net.HttpListener
$listener.Prefixes.Add($url)
try { $listener.Start() } catch { Write-Host "No se pudo abrir el puerto ${Port}: probar con --port <otro>."; exit 1 }
Write-Host "3D Lite Fast en $url  (carpeta $root)"
Write-Host 'Cerrar esta ventana (o Ctrl+C) para apagarlo.'
if ($Open) { Start-Process $url }
while ($listener.IsListening) {
  $ctx = $listener.GetContext()
  $res = $ctx.Response
  try {
    $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
    if ($rel -eq '') { $rel = 'index.html' }
    $file = [IO.Path]::GetFullPath((Join-Path $root $rel))
    if (-not $file.StartsWith($root) -or -not (Test-Path $file -PathType Leaf)) { $res.StatusCode = 404 }
    else {
      $ext = [IO.Path]::GetExtension($file).ToLower()
      $res.ContentType = if ($types.ContainsKey($ext)) { $types[$ext] } else { 'application/octet-stream' }
      $res.AddHeader('Cache-Control', 'no-cache')
      $bytes = [IO.File]::ReadAllBytes($file)
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    }
  } catch { $res.StatusCode = 500 } finally { $res.Close() }
}
