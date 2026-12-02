import rasterio, numpy as np
from rasterio.windows import Window
from scipy import ndimage
src=rasterio.open('dem_raw_10m.tif')
H,W=src.height,src.width; B=5
bh,bw=(H+B-1)//B,(W+B-1)//B
bar=np.zeros((bh,bw),bool)
step=2000
for r0 in range(0,H,step):
    a=src.read(1,window=Window(0,r0,W,min(step,H-r0)))!=src.nodata
    pad=(-a.shape[0])%B; a=np.pad(a,((0,pad),(0,(-W)%B)))
    bar[r0//B:r0//B+a.shape[0]//B]=a.reshape(a.shape[0]//B,B,-1,B).any(axis=(1,3))
T=20  # 20 blocks = 1 km
d=ndimage.distance_transform_edt(~bar)
core=d>T
outside=ndimage.distance_transform_edt(~core)<=T
outside&=~bar
np.save('outside50.npy',outside)
print(bar.shape, bar.mean(), outside.mean())
