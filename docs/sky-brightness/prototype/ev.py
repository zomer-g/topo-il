import sys,json,gzip,glob,numpy as np; sys.path.insert(0,'.'); from model import *
from scipy.optimize import minimize_scalar
def lorenz(y):
    G=np.zeros((1200,1200))
    for tx in (43,44):
        for ty in (19,20):
            a=np.frombuffer(gzip.open(f'raw/lorenz/{y}_{tx}_{ty}.gz').read(),'i1').astype(int); first=128*a[0]+a[1]; r=a[2:] if False else a[1:]
            M=r[:360000].reshape(600,600).copy(); M[0,0]=first; M[:,0]=np.cumsum(M[:,0]); M=np.cumsum(M,1)
            G[(ty-19)*600:][:600,(tx-43)*600:][:,:600]=(5/195)*(np.exp(.0195*M)-1)
    return G   # ratio to natural, from lat 25, lon 30
def lz(G,la,lo): return G[np.round((np.array(la)-25)*120-.5).astype(int),np.round((np.array(lo)-30)*120-.5).astype(int)]
if __name__=='__main__':
    O=json.load(open('obs.json')); src=np.array([o[0] for o in O]); la=np.array([o[2] for o in O]);lo=np.array([o[3] for o in O]);v=np.array([o[4] for o in O]); yr=np.array([int(o[1][:4]) for o in O])
    i=ix(la,lo); S=np.load('S_2015.npy')[i]; S24=np.load('S_2024.npy')[i]; S=np.where(yr>2020,S24,S)
    G=lorenz('2024'); z=22-2.5*np.log10(1+lz(G,la,lo)); gan=(src=='gan'); dark=~gan; out=(v<17.3)&(np.abs(la-30.5177)<.001)
    st=lambda r:f'n={len(r)} bias={r.mean():+.2f} median={np.median(r):+.2f} sd={r.std():.2f} mad*1.48={1.48*np.median(abs(r-np.median(r))):.2f} rms={np.sqrt((r**2).mean()):.2f}'
    for n0 in (22.0,21.8):
        N=N0*10**(-.4*(n0-22)); f=lambda W,m,S=S:v[m]-mag(W*S[m],N)
        for nm,m in(('GaN(fit)',gan&~out),('dark(fit)',dark)):
            W=10**minimize_scalar(lambda lw:np.abs(f(10**lw,m)).sum(),bounds=(2,7),method='bounded').x
            print(f'natural {n0} fit on {nm}: W={W:.3g} | GaN',st(f(W,gan&~out)),'| dark',st(f(W,dark)))
    print('Lorenz 2024 | GaN',st((v-z)[gan&~out]),'| dark',st((v-z)[dark]))
    N=N0; W=10**minimize_scalar(lambda lw:np.abs(v[gan&~out]-mag(10**lw*S[gan&~out])).sum(),bounds=(2,7),method='bounded').x
    for a in np.where(~(src=='ramon'))[0]: print(src[a],O[a][1],la[a],lo[a],'meas',v[a],'model',round(float(mag(W*S[a])),2),'lorenz24',round(float(z[a]),2))
    for d in sorted(set(o[1] for o in O if o[0]=='ramon')):
        m=np.array([o[0]=='ramon' and o[1]==d for o in O]); print('ramon',d,m.sum(),'meas',v[m].mean().round(2),v[m].std().round(2),'model',mag(W*S[m]).mean().round(2),'corr',np.corrcoef(v[m],S[m])[0,1].round(2),'lor',z[m].mean().round(2))
    for k in('K05','K2','F0','F15'):
        s=np.load(f'S_2015_{k}.npy')[i]; w=10**minimize_scalar(lambda lw:np.abs(v[gan&~out]-mag(10**lw*s[gan&~out])).sum(),bounds=(2,7),method='bounded').x
        print(k,f'W={w:.3g} GaN',st(v[gan&~out]-mag(w*s[gan&~out])),'dark',st(v[dark]-mag(w*s[dark])))
    # whole Israel against Lorenz
    L=np.load('S_2024.npy'); g=prep.grid(); h=np.load('elev.npy'); m=np.isfinite(h)&(g[0]>29.5)&(g[0]<33.3)&(g[1]>34.25)&(g[1]<35.65); q=22-2.5*np.log10(1+lz(G,g[0][m],g[1][m])); p=mag(W*L[m]); r=p-q
    print('grid vs Lorenz 2024',st(r),'corr',np.corrcoef(p,q)[0,1].round(3)); json.dump(dict(W=W),open('W.json','w'))
