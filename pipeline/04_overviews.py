import rasterio, numpy as np
from rasterio.enums import Resampling
from rasterio.windows import Window
src=rasterio.open('dem_israel_10m_tin.tif')
for f in (4,16,64):
    H,W=src.height//f, src.width//f
    out=np.empty((H,W),np.float32)
    strip=max(1,2048//f)  # output rows per strip
    for r in range(0,H,strip):
        h=min(strip,H-r)
        a=src.read(1,window=Window(0,r*f,W*f,h*f),out_shape=(h,W),resampling=Resampling.average,masked=True)
        out[r:r+h]=a.filled(np.nan)
    t=src.transform*src.transform.scale(f,f)
    prof=src.profile.copy(); prof.update(width=W,height=H,transform=t,nodata=np.nan,BIGTIFF='NO',blockxsize=256,blockysize=256)
    with rasterio.open(f'dem_ovr{f}.tif','w',**prof) as d: d.write(out,1)
    print(f,out.shape)
