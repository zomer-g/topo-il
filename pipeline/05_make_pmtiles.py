import rasterio, numpy as np, mercantile, io, time, sys
from rasterio.warp import reproject, Resampling, transform_bounds
from rasterio.transform import from_bounds
from rasterio.windows import from_bounds as wfb
from scipy import ndimage
from PIL import Image
from pmtiles.writer import Writer
from pmtiles.tile import zxy_to_tileid, TileType, Compression
TS=512
srcs={13:'dem_israel_10m_tin.tif',12:'dem_israel_10m_tin.tif',11:'dem_ovr4.tif',10:'dem_ovr4.tif',9:'dem_ovr16.tif',8:'dem_ovr16.tif'}
for z in (5,6,7): srcs[z]='dem_ovr64.tif'
ds={p:rasterio.open(p) for p in set(srcs.values())}
d0=ds['dem_israel_10m_tin.tif']
lon0,lat0,lon1,lat1=transform_bounds(d0.crs,'EPSG:4326',*d0.bounds)
def enc(h):
    m=np.isnan(h)
    if m.all(): return None
    if m.any():
        idx=ndimage.distance_transform_edt(m,return_distances=False,return_indices=True)
        h=h[tuple(idx)]
    v=np.clip(h+32768.0,0,65535.99)
    r=np.floor(v/256); g=np.floor(v-r*256); b=np.floor((v-np.floor(v))*256)
    img=np.dstack([r,g,b]).astype(np.uint8)
    bio=io.BytesIO(); Image.fromarray(img).save(bio,'WEBP',lossless=True,quality=100,method=4); return bio.getvalue()
def render(t,src):
    b=mercantile.xy_bounds(t)
    dst=np.full((TS,TS),np.nan,np.float32)
    dt=from_bounds(b.left,b.bottom,b.right,b.top,TS,TS)
    sb=transform_bounds('EPSG:3857',src.crs,b.left,b.bottom,b.right,b.top)
    pad=3*src.res[0]
    w=wfb(sb[0]-pad,sb[1]-pad,sb[2]+pad,sb[3]+pad,src.transform).round_offsets().round_lengths()
    w=w.intersection(rasterio.windows.Window(0,0,src.width,src.height)) if True else w
    a=src.read(1,window=w,boundless=False).astype(np.float32)
    if src.nodata is not None and not np.isnan(src.nodata): a[a==src.nodata]=np.nan
    if np.isnan(a).all(): return None
    reproject(a,dst,src_transform=src.window_transform(w),src_crs=src.crs,src_nodata=np.nan,dst_transform=dt,dst_crs='EPSG:3857',dst_nodata=np.nan,resampling=Resampling.bilinear)
    return dst
tiles=[]
for z in range(5,14): tiles+= list(mercantile.tiles(lon0,lat0,lon1,lat1,[z]))
tiles.sort(key=lambda t:zxy_to_tileid(t.z,t.x,t.y))
print('candidate tiles',len(tiles),flush=True)
t0=time.time(); n=0; kept=0
with open('israel-dem.pmtiles','wb') as f:
    wr=Writer(f)
    for t in tiles:
        n+=1
        try: h=render(t,ds[srcs[t.z]])
        except rasterio.errors.WindowError: h=None
        if h is not None:
            data=enc(h)
            if data: wr.write_tile(zxy_to_tileid(t.z,t.x,t.y),data); kept+=1
        if n%200==0: print(n,kept,round(time.time()-t0),flush=True)
    wr.finalize({"tile_type":TileType.WEBP,"tile_compression":Compression.NONE,"min_zoom":5,"max_zoom":13,
        "min_lon_e7":int(lon0*1e7),"min_lat_e7":int(lat0*1e7),"max_lon_e7":int(lon1*1e7),"max_lat_e7":int(lat1*1e7),
        "center_zoom":8,"center_lon_e7":int(34.85*1e7),"center_lat_e7":int(31.5*1e7)},
        {"name":"Israel DEM 10m (MAPI contours, TIN)","encoding":"terrarium","attribution":"גבהים: המרכז למיפוי ישראל, דרך גרסאות לעם"})
print('done',n,kept,round(time.time()-t0))
