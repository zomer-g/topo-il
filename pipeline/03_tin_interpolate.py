import rasterio, numpy as np, time, warnings
from rasterio.windows import Window
from scipy.interpolate import LinearNDInterpolator
from scipy import ndimage
warnings.filterwarnings('ignore')
src=rasterio.open('dem_raw_10m.tif'); nd=src.nodata
H,W=src.height,src.width
out50=np.load('outside50.npy')
prof=src.profile.copy(); prof.update(compress='deflate',predictor=3,tiled=True,blockxsize=512,blockysize=512,BIGTIFF='YES',nodata=-32768)
C=1250; O=250; t0=time.time(); n=0
with rasterio.open('dem_israel_10m_tin.tif','w',**prof) as dst:
  for r0 in range(0,H,C):
    for c0 in range(0,W,C):
      h=min(C,H-r0); w=min(C,W-c0)
      R0=max(0,r0-O); C0=max(0,c0-O); R1=min(H,r0+h+O); C1=min(W,c0+w+O)
      land=~np.repeat(np.repeat(out50[r0//5:(r0+h+4)//5+1, c0//5:(c0+w+4)//5+1],5,0),5,1)
      land=land[r0%5:r0%5+h, c0%5:c0%5+w] if False else land[:h,:w]
      res=np.full((h,w),-32768,np.float32)
      if land.any():
        a=src.read(1,window=Window(C0,R0,C1-C0,R1-R0))
        ys,xs=np.nonzero(a!=nd); ys,xs=ys[::2],xs[::2]
        if len(ys)>=3:
          f=LinearNDInterpolator(np.c_[xs,ys].astype(np.float32), a[ys,xs])
          # interpolate core + 10px margin for smoothing
          m=10; rr0=r0-R0; cc0=c0-C0
          gy,gx=np.mgrid[max(0,rr0-m):min(R1-R0,rr0+h+m), max(0,cc0-m):min(C1-C0,cc0+w+m)]
          z=f(gx,gy).astype(np.float32)
          v=~np.isnan(z); zz=np.where(v,z,0)
          s=ndimage.gaussian_filter(zz,1)/np.maximum(ndimage.gaussian_filter(v.astype(np.float32),1),1e-6)
          s[~v]=np.nan
          oy=rr0-max(0,rr0-m); ox=cc0-max(0,cc0-m)
          core=s[oy:oy+h, ox:ox+w]
          ok=land & ~np.isnan(core)
          res[ok]=core[ok]
      dst.write(res,1,window=Window(c0,r0,w,h)); n+=1; print(n,round(time.time()-t0),flush=True)
  print('tiles',n,'sec',round(time.time()-t0))
