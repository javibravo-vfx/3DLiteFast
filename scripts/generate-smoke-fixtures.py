"""Generate independent USDC/USD/USDZ test fixtures from our own source asset."""
from pathlib import Path
import sys
from pxr import Sdf, Usd, UsdUtils
source = Path(sys.argv[1]).resolve()
dest = Path(sys.argv[2]).resolve()
dest.mkdir(parents=True, exist_ok=True)
stage = Usd.Stage.Open(str(source))
assert stage and stage.GetPrimAtPath("/Studio/Sphere")
for ext in ("usd", "usdc"):
    target = dest / ("studio." + ext)
    assert stage.GetRootLayer().Export(str(target))
    opened = Usd.Stage.Open(str(target))
    assert opened and opened.GetPrimAtPath("/Studio/Sphere"), str(target)
assert UsdUtils.CreateNewUsdzPackage(Sdf.AssetPath(str(source)), str(dest/"studio.usdz"))
opened = Usd.Stage.Open(str(dest/"studio.usdz"))
assert opened and opened.GetPrimAtPath("/Studio/Sphere"), "studio.usdz"

# Original one-triangle OBJ and glTF binary fixtures.
import json, struct
(dest/"triangle.obj").write_text("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 3\n")
data=struct.pack("<9f3H",0,0,0,1,0,0,0,1,0,0,1,2)
data+=b"\0"*((-len(data))%4)
doc={"asset":{"version":"2.0"},"scene":0,"scenes":[{"nodes":[0]}],"nodes":[{"mesh":0}],
     "meshes":[{"primitives":[{"attributes":{"POSITION":0},"indices":1}]}],
     "buffers":[{"byteLength":len(data)}],"bufferViews":[{"buffer":0,"byteOffset":0,"byteLength":36,"target":34962},{"buffer":0,"byteOffset":36,"byteLength":6,"target":34963}],
     "accessors":[{"bufferView":0,"componentType":5126,"count":3,"type":"VEC3","min":[0,0,0],"max":[1,1,0]},{"bufferView":1,"componentType":5123,"count":3,"type":"SCALAR"}]}
js=json.dumps(doc,separators=(",",":")).encode();js+=b" "*((-len(js))%4)
chunks=struct.pack("<I4s",len(js),b"JSON")+js+struct.pack("<I4s",len(data),b"BIN\0")+data
(dest/"triangle.glb").write_bytes(struct.pack("<4sII",b"glTF",2,len(chunks)+12)+chunks)
