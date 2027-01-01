"""Cut VIIRS (EOG VNL v2.1 copy on Zenodo) to the region, on a 0.9 km local grid; and the DEM on the same grid."""
import sys,zlib,numpy as np
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0,'.'); from cog import *
LAT0,LAT1,LON0,LON1=26.5,37.0,29.5,40.5; LONC=35.0; KM=111.32; CELL=0.9
ny=int((LAT1-LAT0)*KM/CELL); nx=int(2*5.0*KM*0.87/CELL)
def grid():
    lat=LAT1-(np.arange(ny)+.5)*CELL/KM; x=(np.arange(nx)+.5-nx/2)*CELL
    la=np.repeat(lat[:,None],nx,1); return la, LONC+x[None]/(KM*np.cos(np.radians(la)))
def itm(la,lo):
    a,f=6378137.0,1/298.257222101; e2=f*(2-f); k0=1.0000067; p=np.radians(la); l=np.radians(lo-35.2045169444)
    p0=np.radians(31.7343936111); ep=e2/(1-e2)
    M=lambda p:a*((1-e2/4-3*e2**2/64-5*e2**3/256)*p-(3*e2/8+3*e2**2/32+45*e2**3/1024)*np.sin(2*p)+(15*e2**2/256+45*e2**3/1024)*np.sin(4*p)-35*e2**3/3072*np.sin(6*p))
    N=a/np.sqrt(1-e2*np.sin(p)**2);T=np.tan(p)**2;C=ep*np.cos(p)**2;A=l*np.cos(p)
    return 219529.584+k0*N*(A+(1-T+C)*A**3/6), 626907.39+k0*(M(p)-M(p0)+N*np.tan(p)*(A**2/2+(5-T+9*C+4*C*C)*A**4/24))
def viirs(y):
    s=Src(f'raw/vnl/{y}.tif'); t=ifds(s,1)[0]; off=val(s,t,324); cnt=val(s,t,325); W=86400; tx=-(-W//512); px=15/3600
    c0=int((LON0+180)/px); c1=int((LON1+180)/px); r0=int((87.37-LAT1)/px); r1=int((87.37-LAT0)/px)
    out=np.zeros(((r1//512-r0//512+1)*512,(c1//512-c0//512+1)*512),'i2')
    for i in range(r0//512,r1//512+1):
        for j in range(c0//512,c1//512+1):
            k=i*tx+j
            if cnt[k]: out[(i-r0//512)*512:][:512,(j-c0//512)*512:][:,:512]=np.frombuffer(zlib.decompress(s.get(int(off[k]),int(cnt[k]))),'<i2').reshape(512,512)
    a=out[r0%512:r0%512+r1-r0,c0%512:c0%512+c1-c0].astype('f4'); print(y,'native max',a.max(),'n at max',(a==a.max()).sum(),'nodata',(a<0).sum(),'lit share',(a>0).mean()); a[a<0]=0
    # flux-conserving: put each native pixel (area in km2 * radiance) in its cell
    la=LAT1-(np.arange(a.shape[0])+.5)*px; lo=LON0+(np.arange(a.shape[1])+.5)*px
    yi=((LAT1-la)*KM/CELL).astype(int); xs=(lo[None]-LONC)*KM*np.cos(np.radians(la))[:,None]; xi=np.floor(xs/CELL+nx/2).astype(int)
    ok=(xi>=0)&(xi<nx)&(yi[:,None]<ny); area=(px*KM)**2*np.cos(np.radians(la))[:,None]
    g=np.bincount((yi[:,None]*nx+xi)[ok],weights=(a/10*area)[ok],minlength=ny*nx)[:ny*nx].reshape(ny,nx)
    return g   # nW/cm2/sr * km2 per cell
def dem():
    s=Src('C:/Users/zomer/Downloads/dem_raw_10m.tif'); t=ifds(s,1)[0]; off=val(s,t,324);cnt=val(s,t,325);W,H=15337,42575;tx=-(-W//256)
    def one(k):
        b=np.frombuffer(zlib.decompress(DATA[off[k]:off[k]+cnt[k]]),'u1').reshape(256,1024)
        v=np.cumsum(b,1,dtype='u1').reshape(256,4,256)[:,::-1].transpose(0,2,1).copy().view('<f4')[:,:,0][4::9,4::9]; return k,v
    import mmap; f=open('C:/Users/zomer/Downloads/dem_raw_10m.tif','rb'); DATA=mmap.mmap(f.fileno(),0,access=mmap.ACCESS_READ)
    m=len(range(4,256,9)); D=np.full((-(-H//256)*m,tx*m),np.nan,'f4')
    ks=[k for k in range(len(off)) if cnt[k]]
    with ThreadPoolExecutor(4) as ex:
        for k,v in ex.map(one,ks): v=np.where(v<-1000,np.nan,v); D[k//tx*m:][:m,k%tx*m:][:,:m]=v
    return D,m
if __name__=='__main__':
    w=sys.argv[1]
    if w=='dem': D,m=dem(); np.savez('dem90.npz',D=D,m=m); print(D.shape,np.nanmin(D),np.nanmax(D),np.isfinite(D).mean())
    else: g=viirs(w); np.save(f'viirs_{w}.npy',g); print(w,g.shape,g.sum())
