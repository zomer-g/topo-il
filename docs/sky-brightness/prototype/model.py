import sys,json,numpy as np; sys.path.insert(0,'.'); import prep,psf
from scipy.signal import fftconvolve; from scipy.ndimage import gaussian_filter,median_filter
CELL=prep.CELL
def lights(ms):
    a=np.mean([np.load(f'm_{m}.npy') for m in ms],0).astype('f4'); b=a[:2520//24*24,:2640//24*24].reshape(105,24,110,24)
    bg=np.percentile(b,15,axis=(1,3)); bg=median_filter(bg,9); bg=np.kron(bg,np.ones((24,24))).astype('f4')  # airglow floor
    e=a-bg; e[e<0.35]=0; return togrid(e)
def togrid(e):                                    # radiance of each pixel times its area, summed per cell
    px=15/3600; la=37-(np.arange(2520)+.5)*px; lo=29.5+(np.arange(2640)+.5)*px
    yi=((prep.LAT1-la)*prep.KM/CELL).astype(int); xi=np.floor((lo[None]-35)*prep.KM*np.cos(np.radians(la))[:,None]/CELL+prep.nx/2).astype(int)
    ok=(xi>=0)&(xi<prep.nx)&(yi[:,None]<prep.ny); ar=(px*prep.KM)**2*np.cos(np.radians(la))[:,None]
    return np.bincount((yi[:,None]*prep.nx+xi)[ok],weights=(e*ar)[ok],minlength=prep.ny*prep.nx)[:prep.ny*prep.nx].reshape(prep.ny,prep.nx)
def kernel(ho,RMAX=280,**k):
    n=int(RMAX/CELL); i=np.arange(-n,n+1)*CELL; X,Y=np.meshgrid(i,i); d=np.hypot(X,Y)
    g=np.geomspace(.02,RMAX*1.5,260); p=np.log(psf.psf(g,ho,**k)+1e-40); f=lambda d:np.exp(np.interp(np.log(np.maximum(d,.02)),np.log(g),p))
    K=f(d); o=(np.arange(9)-4)/9*CELL; c=slice(n-3,n+4)
    K[c,c]=np.mean([f(np.hypot(X[c,c]+a,Y[c,c]+b)) for a in o for b in o],0); K[d>RMAX]=0; return K
HB=np.array([-.4,0,.3,.6,1.,1.5,2.2])
def elev():
    z=np.load('dem90.npz'); D,m=z['D'],int(z['m']); la,lo=prep.grid(); E,N=prep.itm(la,lo); c=((E-130477.04)/90/ (256/9/m)).astype(int); r=((803940.27-N)/90/(256/9/m)).astype(int)
    w=np.isfinite(D); s=gaussian_filter(np.where(w,D,0).astype('f4'),5); q=gaussian_filter(w.astype('f4'),5); F=np.where(q>1e-4,s/np.maximum(q,1e-9),np.nan)
    ok=(c>=0)&(r>=0)&(c<D.shape[1])&(r<D.shape[0]); h=np.full(la.shape,np.nan); h[ok]=F[r[ok],c[ok]]; return h/1000
def sky(L,h,**k):
    hh=np.where(np.isfinite(h),h,.3); S=np.stack([fftconvolve(L,kernel(a,**k),'same') for a in HB]); S=np.maximum(S,0)
    i=np.clip(np.searchsorted(HB,hh)-1,0,len(HB)-2); f=np.clip((hh-HB[i])/(HB[i+1]-HB[i]),0,1); t=lambda j:np.take_along_axis(S,j[None],0)[0]
    return t(i)*(1-f)+t(i+1)*f
def ix(la,lo): return ((prep.LAT1-np.array(la))*prep.KM/CELL).astype(int),np.floor((np.array(lo)-35)*prep.KM*np.cos(np.radians(la))/CELL+prep.nx/2).astype(int)
N0=174.
mag=lambda art,n=N0:22-2.5*np.log10((art+n)/N0)
if __name__=='__main__':
    h=elev(); np.save('elev.npy',h); print('elev Ramon,Jerusalem,Dead Sea,Hermon',[round(float(h[tuple(x[0] for x in ix([a],[b]))]),2) for a,b in((30.61,34.80),(31.78,35.21),(31.5,35.48),(33.3,35.77))])
    for y,ms in(('2015',('201501','201506')),('2024',('202402','202404','202409','202411'))):
        L=lights(ms); np.save(f'L_{y}.npy',L); S=sky(L,h); np.save(f'S_{y}.npy',S); print(y,L.sum(),S.max())
    L=np.load('L_2015.npy')
    for n,k in(('K05',dict(K=.5)),('K2',dict(K=2.)),('F0',dict(F=0.)),('F15',dict(F=.15))): np.save(f'S_2015_{n}.npy',sky(L,h,**k))
