"""Minimal reader of (Big)TIFF tags and tiles, for local heads and http ranges."""
import struct,zlib,sys,urllib.request
import numpy as np
T={1:('B',1),2:('s',1),3:('H',2),4:('I',4),5:('II',8),11:('f',4),12:('d',8),13:('I',4),16:('Q',8)}
class Src:
    def __init__(s,p): s.p=p; s.http=p.startswith('http'); s.f=None if s.http else open(p,'rb'); s.h=s._get(0,1<<20) if s.http else b''
    def _get(s,a,n):
        if not s.http: s.f.seek(a); return s.f.read(n)
        r=urllib.request.Request(s.p,headers={'Range':f'bytes={a}-{a+n-1}','User-Agent':'python-research'}); return urllib.request.urlopen(r,timeout=60).read()
    def get(s,a,n): return s.h[a:a+n] if a+n<=len(s.h) else s._get(a,n)
def ifds(s,maxn=12):
    b=s.get(0,16); e='<' if b[:2]==b'II' else '>'; big=struct.unpack(e+'H',b[2:4])[0]==43
    off=struct.unpack(e+('Q' if big else 'I'),b[8:16] if big else b[4:8])[0]; out=[]
    while off and len(out)<maxn:
        n=struct.unpack(e+('Q' if big else 'H'),s.get(off,8 if big else 2))[0]; p=off+(8 if big else 2); es=20 if big else 12
        d=s.get(p,n*es+8); t={}
        for i in range(n):
            x=d[i*es:(i+1)*es]; tag,ty=struct.unpack(e+'HH',x[:4]); c=struct.unpack(e+('Q' if big else 'I'),x[4:12] if big else x[4:8])[0]
            if ty not in T: continue
            sz=T[ty][1]*c; v=x[12:20] if big else x[8:12]
            t[tag]=(ty,c,v if sz<=len(v) else struct.unpack(e+('Q' if big else 'I'),v)[0],e)
        out.append(t); off=struct.unpack(e+('Q' if big else 'I'),d[n*es:n*es+(8 if big else 4)])[0]
    return out
def val(s,t,tag,a=0,n=None):
    ty,c,v,e=t[tag]; n=c-a if n is None else n; w=T[ty][1]
    raw=v[a*w:(a+n)*w] if isinstance(v,bytes) else s.get(v+a*w,n*w)
    if ty==2: return raw
    return np.frombuffer(raw,dtype={3:'u2',4:'u4',16:'u8',12:'f8',11:'f4',1:'u1'}[ty].join([e,'']) if ty!=1 else 'u1',count=n)
if __name__=='__main__':
    s=Src(sys.argv[1])
    for t in ifds(s):
        g=lambda k:(val(s,t,k,0,min(t[k][1],8)) if k in t else None)
        print('size',g(256),g(257),'tile',g(322),g(323),'rps',g(278),'bits',g(258),'fmt',g(339),'comp',g(259),'pred',g(317),'scale',g(33550),'tie',g(33922),'nodata',g(42113),'n',(t.get(324) or t.get(273))[1])
