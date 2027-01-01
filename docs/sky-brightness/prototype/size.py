"""How big would contours (GeoJSON) and raster tiles be for Israel?"""
import sys,json,gzip,io,numpy as np; sys.path.insert(0,'.'); from model import *; from PIL import Image
W=json.load(open('W.json')); S=mag(W['W']*np.load('S_2025.npy'),N0*10**(-.4*(W['nat']-22))); H=np.isfinite(np.load('elev.npy')); from scipy.ndimage import binary_dilation; M=binary_dilation(H,iterations=4)
la,lo=prep.grid()
def lines(t):
    P={}; ys,xs=np.where(M[:-1,:-1]); V=S>=t
    def e(y,x,y2,x2): f=(t-S[y,x])/(S[y2,x2]-S[y,x]); return (round(float(lo[y,x]+f*(lo[y2,x2]-lo[y,x])),4),round(float(la[y,x]+f*(la[y2,x2]-la[y,x])),4))
    segs=[]
    k=V[:-1,:-1]*8+V[:-1,1:]*4+V[1:,1:]*2+V[1:,:-1]*1
    for y,x in zip(*np.where(M[:-1,:-1]&(k>0)&(k<15))):
        c=[(y,x,y,x+1),(y,x+1,y+1,x+1),(y+1,x,y+1,x+1),(y,x,y+1,x)]; p=[e(*a) for a in c if V[a[0],a[1]]!=V[a[2],a[3]]]; segs+=[p[:2]]+([p[2:]] if len(p)==4 else [])
    for a,b in segs: P.setdefault(a,[]).append(b); P.setdefault(b,[]).append(a)
    out=[]; seen=set()
    for s in P:
        if s in seen: continue
        l=[s];seen.add(s);c=s
        while True:
            nx=[q for q in P[c] if q not in seen]
            if not nx: break
            c=nx[0]; seen.add(c); l.append(c)
        if len(l)>4: out.append(l)
    return out
for step in (.5,.25):
    f=[{'type':'Feature','properties':{'m':float(t)},'geometry':{'type':'MultiLineString','coordinates':lines(t)}} for t in np.arange(17,21.6,step)]; b=json.dumps({'type':'FeatureCollection','features':f},separators=(',',':')).encode(); print('contours step',step,len(b)//1000,'KB gz',len(gzip.compress(b))//1000,'points',sum(len(l) for x in f for l in x['geometry']['coordinates']))
r,c=np.where(M); im=np.clip((22.2-S)/.03,0,255).astype('u1')[r.min():r.max(),c.min():c.max()]; o=io.BytesIO(); Image.fromarray(im).save(o,'PNG',optimize=True); print('whole country as one 8-bit grid',im.shape,len(o.getvalue())//1000,'KB')
