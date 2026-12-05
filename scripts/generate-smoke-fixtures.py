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
