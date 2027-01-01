"""The 2015 annual composite in place of the monthly files, for the calibration; and is its scale the scale of 2025?"""
import sys; sys.path.insert(0,'.'); from model import *
a,b=np.load('a_2015.npy'),np.load('a_2025.npy'); m=np.mean([np.load(f'm_{k}.npy') for k in ('201501','201506')],0)
for lo,hi in((.3,1),(1,5),(5,20),(20,60),(60,1e4)):
    k=(a>lo)&(a<=hi); print(f'2015 radiance {lo}..{hi}: n={k.sum()} 2025/2015 median %.2f, lit in 2025 %.2f | monthly 2015/annual 2015 median %.2f'%(np.median(b[k]/a[k]),(b[k]>0).mean(),np.median(m[k]/a[k])))
k=(a>0)&(a<.3); print('light below 0.3 in 2015: share of pixels %.3f, share of all light %.4f'%(k.mean(),a[k].sum()/a.sum()))
h=np.load('elev.npy'); L=togrid(a); S=sky(L,h); np.save('L_2015.npy',L); np.save('S_2015.npy',S)
for n,q in(('K05',dict(K=.5)),('K2',dict(K=2.)),('F0',dict(F=0.)),('F15',dict(F=.15))): np.save(f'S_2015_{n}.npy',sky(L,h,**q))
