import rasterio, numpy as np, time
from scipy.interpolate import LinearNDInterpolator
from scipy import ndimage
raw=rasterio.open('dem_raw_gushdan_5m.tif')
r=raw.read(1); prof=raw.profile; nd=raw.nodata
valid=r!=nd; sea=np.load('sea.npy')
# thin points: keep every contour pixel but subsample by 2 to speed
ys,xs=np.nonzero(valid)
sel=slice(None,None,2)
pts=np.c_[xs[sel],ys[sel]].astype(np.float32); vals=r[ys[sel],xs[sel]]
# add sea points at 0 along sea boundary so coast interpolates to 0
edge=sea & ndimage.binary_dilation(~sea, iterations=1)
ey,ex=np.nonzero(edge); ey,ex=ey[::4],ex[::4]
pts=np.r_[pts,np.c_[ex,ey]]; vals=np.r_[vals,np.zeros(len(ex),np.float32)]
t=time.time(); f=LinearNDInterpolator(pts,vals); print('tri',time.time()-t, len(pts))
gy,gx=np.mgrid[0:r.shape[0],0:r.shape[1]]
out=np.full(r.shape,np.nan,np.float32)
land=~sea
out[land]=f(gx[land],gy[land]).astype(np.float32)
print('interp',time.time()-t)
# light smoothing (sigma 2 px = 10m) on land only
o=np.where(np.isnan(out),0,out); w=(~np.isnan(out)).astype(np.float32)
s=ndimage.gaussian_filter(o,2)/np.maximum(ndimage.gaussian_filter(w,2),1e-6)
s[~land|np.isnan(out)]=np.nan
np.save('gd_tin.npy',s)
prof.update(nodata=-32768, dtype='float32', compress='deflate', predictor=3, tiled=True)
with rasterio.open('dem_gushdan_5m_tin.tif','w',**prof) as d: d.write(np.where(np.isnan(s),-32768,s).astype(np.float32),1)
print('done',time.time()-t)
