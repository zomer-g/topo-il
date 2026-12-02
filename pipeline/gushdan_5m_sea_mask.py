import rasterio, numpy as np, time
from scipy.interpolate import LinearNDInterpolator
from scipy import ndimage
raw=rasterio.open('dem_raw_gushdan_5m.tif')
r=raw.read(1); prof=raw.profile; nd=raw.nodata
valid=r!=nd
print('shape',r.shape,'contour px',valid.sum(), 'unique h', np.unique(r[valid])[:15])
# sea: 4-connected flood from west edge through non-contour cells
free=~valid
lab,n=ndimage.label(free, structure=[[0,1,0],[1,1,1],[0,1,0]])
west=np.unique(lab[:,0]); west=west[west>0]
sea=np.isin(lab,west)
print('sea frac', sea.mean())
np.save('sea.npy',sea)
