"""Ground height in our DEM under each placed model (place_100.py), for the drawings that do not write their 0.00.
python -X utf8 -I ground_100.py <pilot100 folder> <israel-dem-v3.pmtiles> <repo root>   (the site's venv: needs pmtiles)
"""
import json, sys
from io import BytesIO
import numpy as np
from PIL import Image
from pmtiles.reader import MmapSource, Reader

P, DEM, ROOT = sys.argv[1:4]
src = open(ROOT + "/pipeline/11_mapi_names.py", encoding="utf-8").read()
i = src.index("class Dem")
ns = {"np": np, "Image": Image, "Reader": Reader, "MmapSource": MmapSource, "BytesIO": BytesIO, "STEP_M": 5, "math": __import__("math")}
exec(src[i:src.find("\n\n\n", i)], ns)
d = ns["Dem"](DEM)
out = {k: d.height(*p) for k, p in json.load(open(P + "/place/at.json")).items()}
json.dump(out, open(P + "/place/ground.json", "w"))
print(len(out), "heights")
