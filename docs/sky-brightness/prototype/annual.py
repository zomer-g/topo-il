"""Cut an EOG annual composite (.tif.gz, as downloaded) to the region, streaming: the whole world is never on the disk or in memory."""
import sys,gzip,struct,numpy as np
SZ={1:1,2:1,3:2,4:4,5:8,11:4,12:8,13:4,16:8}; FM={1:'B',3:'H',4:'I',13:'I',16:'Q',11:'f',12:'d'}
class Gz:                                       # forward reading only; keeps the tail for an IFD at the end
    def __init__(s,p): s.f=gzip.open(p,'rb'); s.pos=0
    def skip(s,to):
        while s.pos<to:
            b=s.f.read(min(1<<24,to-s.pos)); s.pos+=len(b)
            if not b: raise EOFError
    def at(s,a,n): s.skip(a); b=s.f.read(n); s.pos+=len(b); return b
def ifd(p):
    g=Gz(p); h=g.at(0,16); e='<' if h[:2]==b'II' else '>'; big=struct.unpack(e+'H',h[2:4])[0]==43
    off=struct.unpack(e+('Q' if big else 'I'),h[8:16] if big else h[4:8])[0]; print('big' if big else 'classic','IFD at',off,flush=True)
    base=off; buf=h[off:] if off<16 else b''; 
    if off>=16: g.skip(off)
    buf+=g.f.read(1<<22); n=struct.unpack(e+('Q' if big else 'H'),buf[:8 if big else 2])[0]; o=8 if big else 2; es=20 if big else 12; t={}
    for i in range(n):
        x=buf[o+i*es:o+(i+1)*es]; tag,ty=struct.unpack(e+'HH',x[:4]); c=struct.unpack(e+('Q' if big else 'I'),x[4:12] if big else x[4:8])[0]; v=x[12:] if big else x[8:]; sz=SZ[ty]*c
        if sz>len(v): a=struct.unpack(e+('Q' if big else 'I'),v)[0]; v=buf[a-base:a-base+sz] if a>=base else h[a:a+sz]
        t[tag]=v[:sz] if ty==2 else np.frombuffer(v[:sz],e+FM[ty]) if ty in FM else v
        if ty!=2 and ty in FM and len(t[tag])!=c: raise ValueError(f'tag {tag} is outside the read part')
    return t
if __name__=='__main__':
    # two jobs that can run side by side: "head" reads the tags at the end of the file, "cut" the rows; cut assumes the layout that head prints
    job,p=sys.argv[1:3]; W,H,px,r0,c0,nr,nc=86401,33601,15/3600,9120,50280,2520,2640      # from 75 N, 180 W; 86401 wide, one more than the monthly files
    if job=='head':
        t=ifd(p); print({k:(v[:6] if len(v)>6 else v) for k,v in t.items()})
        o=t[273]; print('rows follow one another from byte 16:',bool((o==16+np.arange(len(o),dtype='u8')*W*4*int(t[278][0])).all()))
    else:
        g=Gz(p); a=np.zeros((nr,nc),'f4')
        for k in range(nr): a[k]=np.frombuffer(g.at(16+((r0+k)*W+c0)*4,nc*4),'<f4')
        print('max %.1f min %.3f lit share %.3f'%(a.max(),a.min(),(a>0).mean()),'smallest lit',np.sort(a[a>0])[:3]); np.save(sys.argv[3],a)
