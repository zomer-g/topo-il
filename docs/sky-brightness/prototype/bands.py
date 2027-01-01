"""The estimate as filled bands, one MultiPolygon a band that never overlap, for a GeoJSON plugin: bands.py <out.geojson>"""
import sys,json,gzip; sys.path.insert(0,'.'); from model import *; from scipy.ndimage import binary_dilation,binary_closing
W=json.load(open('W.json')); S=mag(W['W']*np.load('S_2025.npy'),N0*10**(-.4*(W['nat']-22))).astype('f8'); la,lo=prep.grid()
from scipy.ndimage import gaussian_filter
Q=gaussian_filter(binary_dilation(binary_closing(np.isfinite(np.load('elev.npy')),iterations=12),iterations=5).astype('f8'),2.5)-.5; M=Q>0   # the country and about 5 km round it, a smooth edge
def cut(P,i,t,up):
    """The part of a convex polygon where value i is over t (up) or under it; a cut point is the same from both sides."""
    o=[]
    for k,p in enumerate(P):
        q=P[k-1]; f,g=(q[i]>=t)==up,(p[i]>=t)==up
        if f!=g: u,v=(q,p) if q[:2]<p[:2] else (p,q); w=(t-u[i])/(v[i]-u[i]); o.append(tuple(t if j==i else u[j]+w*(v[j]-u[j]) for j in range(4)))
        if g: o.append(p)
    return o
T=[]; ys,xs=np.where((Q[:-1,:-1]>0)|(Q[:-1,1:]>0)|(Q[1:,1:]>0)|(Q[1:,:-1]>0))
for y,x in zip(*map(np.ndarray.tolist,(ys,xs))):
    a,b,c,d=[(float(lo[j]),float(la[j]),float(S[j]),float(Q[j])) for j in((y,x),(y+1,x),(y+1,x+1),(y,x+1))]
    for t in((a,b,c),(a,c,d)):
        t=list(t)
        if min(p[3] for p in t)<0: t=cut(t,3,0.,True)
        if len(t)>2: T.append((min(p[2] for p in t),max(p[2] for p in t),t))
def band(a,b):
    """Rings round a<=S<b: what each triangle gives, and then the edges two neighbours share cancel out."""
    E={}; key=lambda p:(round(p[0],7),round(p[1],7))
    for l,h,t in T:
        if h<a or l>=b: continue
        if l<a: t=cut(t,2,a,True)
        if h>=b: t=cut(t,2,b,False)
        k=[key(p) for p in t]; k=[p for i,p in enumerate(k) if p!=k[i-1]]
        if len(k)<3: continue
        for i,p in enumerate(k):
            e=(k[i-1],p)
            if (p,k[i-1]) in E: del E[p,k[i-1]]
            else: E[e]=1
    N={}; out=[]
    for p,q in E: N.setdefault(p,[]).append(q)
    while N:
        s=next(iter(N)); r=[s]
        while True:
            q=N[r[-1]].pop()
            if not N[r[-1]]: del N[r[-1]]
            if q==s: break
            r.append(q)
        p=np.array(r)
        if len(p)>2 and abs(area(p))>1e-4: out.append(p)
    return out
def area(p): x=p[:,0]*111.32*np.cos(np.radians(31.5)); y=p[:,1]*111.32; return .5*np.sum(x*np.roll(y,-1)-np.roll(x,-1)*y)
def inside(q,p):
    x,y=p[:,0],p[:,1]; x2,y2=np.roll(x,-1),np.roll(y,-1); c=(y>q[1])!=(y2>q[1]); return (c&(q[0]<(x2-x)*(q[1]-y)/np.where(y2==y,1,y2-y)+x)).sum()%2==1
def polys(R):
    """Even-odd nesting: a ring inside an even number of others is an outer one, the rest are holes of the nearest."""
    R=sorted(R,key=lambda p:-abs(area(p))); up=[[j for j in range(i) if inside(R[i][0],R[j])] for i in range(len(R))]; P={i:[R[i]] for i in range(len(R)) if len(up[i])%2==0}
    for i in range(len(R)):
        if len(up[i])%2: P[up[i][-1]].append(R[i])
    out=[]
    for rs in P.values():
        g=[]
        for k,p in enumerate(rs):
            if (area(p)>0)!=(k==0): p=p[::-1]
            q=[[round(float(a),4),round(float(b),4)] for a,b in p]; q=[v for i,v in enumerate(q) if v!=q[i-1]]
            if len(q)>2: g.append(q+[q[0]])
        out.append(g)
    return out
B=[(0,18,'שמי כרך','רק הכוכבים הבהירים'),(18,19,'שמיים בהירים מאוד','שביל החלב כמעט לא נראה'),(19,20,'שמיים בהירים','שביל החלב חלש, רק גבוה בשמיים'),(20,20.5,'שמיים חשוכים למחצה','שביל החלב נראה, חלש ליד האופק'),(20.5,21,'שמיים חשוכים','שביל החלב נראה היטב גבוה בשמיים'),(21,21.25,'שמיים חשוכים מאוד','שביל החלב ברור, ויש הילות אור באופק'),(21.25,25,'מהחשוכים בארץ','שביל החלב ברור ומלא פרטים')]
F=[]
for a,b,t,s in B:
    c=polys(band(a,b)); n='מתחת ל-%g'%b if not a else '%g עד %g'%(a,b) if b<25 else '%g ומעלה'%a
    F.append({'type':'Feature','properties':{'b':a,'t':t,'m':n,'s':s,'y':'2025','n':'אומדן ממודל, לא מדידה'},'geometry':{'type':'MultiPolygon','coordinates':c}})
    print(n,len(c),'polygons, share of area %.3f'%(sum(abs(area(np.array(r)))*(1 if k==0 else -1) for g in c for k,r in enumerate(g))/ (M.sum()*.81)),'grid %.3f'%(((S>=a)&(S<b)&M).sum()/M.sum()))
o=json.dumps({'type':'FeatureCollection','features':F},ensure_ascii=False,separators=(',',':')).encode(); open(sys.argv[1],'wb').write(o); print(len(o)//1000,'KB, gz',len(gzip.compress(o))//1000)
# random places: exactly one band, and the one the grid says
g=np.random.default_rng(1); ok=bad=0; ys,xs=np.where(M); far=[]
for k in g.choice(len(ys),600,replace=False):
    y,x=ys[k],xs[k]; q=(lo[y,x]+1e-5,la[y,x]+1e-5); h=[f['properties']['b'] for f in F if sum(inside(q,np.array(r[:-1])) for p in f['geometry']['coordinates'] for r in p)%2]
    w=[b[0] for b in B if b[0]<=S[y,x]<b[1]]
    if h==w: ok+=1
    else: bad+=1; far.append(round(min(abs(S[y,x]-t) for t in (18,19,20,20.5,21,21.25)),3))
print('places checked: right',ok,'wrong',bad,'their distance from a band edge',far)
