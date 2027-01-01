"""Zenith skyglow of a unit ground source at distance d, own single-scattering code with a Garstang style
double-scattering factor. Equations as published in Garstang 1986/1989 and Cinzano & Falchi; Henyey-Greenstein for aerosols."""
import numpy as np
R=6371.; cR=0.104; sR=0.0117                     # Rayleigh: 1/km, sea level, V band
def psf(d,ho,hs=0.2,K=1.0,G=0.15,F=0.10,g=0.65,hmax=35.):
    sA=11.11*K*sR; cA=0.657+0.059*K              # aerosol (Garstang's clarity K)
    d=np.atleast_1d(d)[:,None]; u=np.linspace(0,1,400)[None]; z=0.01+(hmax-.01)*u**2.5; dz=np.gradient(z[0])[None]   # height over the observer
    H=ho+z; drop=d**2/(2*R); h=H-hs-drop         # scatterer over the source's horizon plane
    s=np.sqrt(d**2+h**2); mu=h/s; up=mu>0.0; psi=np.arccos(np.clip(mu,0,1))
    I=(2*G*(1-F)*np.clip(mu,0,1)+0.554*F*psi**4)/(2*np.pi)
    col=lambda c,a,b:(np.exp(-c*a)-np.exp(-c*b))/c
    lo=min(hs,ho); m=np.maximum(mu,.02)
    dh=np.where(np.abs(H-hs)<1e-3,1e-3,H-hs)     # mean density between the two heights times the path
    tr=sR*np.abs(col(cR,hs,hs+dh))/np.abs(dh)*s; ta=sA*np.abs(col(cA,hs,hs+dh))/np.abs(dh)*s
    vr=sR*col(cR,ho,H); va=sA*col(cA,ho,H)
    ct=-mu                                       # turning from the upward path to straight down
    pR=3/(16*np.pi)*(1+ct**2); pA=(1-g*g)/(4*np.pi*(1+g*g-2*g*ct)**1.5)
    beta=sR*np.exp(-cR*H)*pR+sA*np.exp(-cA*H)*pA
    DS=1+ta+tr/3
    return (np.where(up,I/s**2*np.exp(-(tr+ta+vr+va))*beta*DS,0)*dz).sum(1)
if __name__=='__main__':
    d=np.array([.3,1,3,10,20,40,80,120,160,200,250,300.]); 
    for h in(0,.5,.8,1.5): 
        p=psf(d,h); print(h,' '.join('%.2e'%x for x in p),'slope',np.round(np.diff(np.log(p+1e-30))/np.diff(np.log(d)),2))
