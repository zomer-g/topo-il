import json,numpy as np,sys; sys.path.insert(0,'.'); from ev import *; from scipy.optimize import minimize
O=json.load(open('obs.json')); la=np.array([o[2] for o in O]);lo=np.array([o[3] for o in O]);v=np.array([o[4] for o in O]); yr=np.array([int(o[1][:4]) for o in O]); src=np.array([o[0] for o in O])
i=ix(la,lo); S=np.where(yr>2020,np.load('S_2025.npy')[i],np.load('S_2015.npy')[i]); G=lorenz('2024'); z=22-2.5*np.log10(1+lz(G,la,lo))
def area(k):
    if src[k]=='ramon': return 'Ramon crater'
    a,b=la[k],lo[k]
    if a<29.53: return 'Eilat hills'
    if a<29.6: return 'Eilat city'
    if a<30.45: return 'Nahal Barak'
    if a<30.54: return 'Borot Lotz'
    if a<30.7: return 'Ramon crater' if b>34.9 else 'Mitzpe Ramon'
    return 'Irbid (Jordan)' if b>35.7 else 'Jezreel' if 32.5<a<32.7 else 'Haifa' if a>32.7 else 'Jerusalem'
A=np.array([area(k) for k in range(len(O))]); U=sorted(set(A)); bad=(v<17.3)&(A=='Borot Lotz')
med=lambda x,a:np.median(x[(A==a)&~bad]); mv=np.array([med(v,a) for a in U])
def pred(p): return mag(10**p[0]*S,N0*10**(-.4*p[1]))
def fit(use): return min((minimize(lambda p:sum(abs(med(v-pred(p),a)) for a in use)+.5*abs(p[1]+.15),[w,-.1],method='Nelder-Mead') for w in(4.6,4.9)),key=lambda r:r.fun).x
p=fit(U); print('joint W=%.3g natural=%.2f'%(10**p[0],22+p[1])); cv=[]
for a in U:
    q=fit([b for b in U if b!=a]); e=med(v-pred(q),a); cv.append(e); print(f'{a:16} n={((A==a)&~bad).sum():3} meas {med(v,a):.2f} joint {med(pred(p),a):.2f} left-out err {e:+.2f} lorenz err {med(v-z,a):+.2f}')
cv=np.array(cv); print('area CV rms %.2f median abs %.2f'%(np.sqrt((cv**2).mean()),np.median(abs(cv))))
d=A=='Ramon crater'; r=(v-pred(p))[d]; print('crater only: sd of measurements %.3f, sd of residual %.3f, corr %.2f, lorenz resid sd %.3f'%(v[d].std(),r.std(),np.corrcoef(v[d],pred(p)[d])[0,1],(v-z)[d].std()),'| all points sd resid %.2f'%(v-pred(p))[~bad].std())
json.dump(dict(W=10**p[0],nat=22+p[1]),open('W.json','w'))
S1,S2=np.load('S_2015.npy'),np.load('S_2025.npy'); n=N0*10**(-.4*p[1]); W=10**p[0]
for nm,y,x in(('Tel Aviv',32.07,34.78),('Jerusalem',31.78,35.21),('Haifa',32.80,34.99),('Beer Sheva',31.25,34.79),('Mitzpe Ramon',30.61,34.80),('Borot Lotz',30.5278,34.6265),('Eilat',29.555,34.95),('Hermon',33.30,35.78),('Katzrin',32.99,35.69),('Ein Gedi',31.46,35.39),('Paran valley',30.3,35.1),('Modiin',31.9,35.01),('Meron',33.0,35.41)):
    j=tuple(c[0] for c in ix([y],[x])); print(nm,'2015 %.2f 2025 %.2f'%(mag(W*S1[j],n),mag(W*S2[j],n)),'lorenz24 %.2f'%(22-2.5*np.log10(1+lz(G,[y],[x])[0])),'artificial/natural %.1f'%(W*S2[j]/n))
g=prep.grid(); h=np.load('elev.npy'); m=np.isfinite(h)&(g[0]>29.5)&(g[0]<33.3)&(g[1]>34.25)&(g[1]<35.65); P=mag(W*S2[m],n); print('share of land darker than 21.5: %.2f, 21: %.2f, brighter than 20: %.2f'%((P>21.5).mean(),(P>21).mean(),(P<20).mean()),'vs lorenz',st2:=np.round([np.mean(P-(22-2.5*np.log10(1+lz(G,g[0][m],g[1][m])))),np.std(P-(22-2.5*np.log10(1+lz(G,g[0][m],g[1][m]))))],2))
L2=np.load('L_2025.npy'); K=kernel(.8); j=tuple(c[0] for c in ix([30.53],[34.63])); c=K.shape[0]//2; y0,x0=j[0]-c,j[1]-c; ys=slice(max(0,-y0),min(K.shape[0],L2.shape[0]-y0)); xs=slice(max(0,-x0),min(K.shape[1],L2.shape[1]-x0)); C=L2[y0+ys.start:y0+ys.stop,x0+xs.start:x0+xs.stop]*K[ys,xs]; yy,xx=np.mgrid[ys,xs]; r=np.hypot(yy-c,xx-c)*CELL
print('Borot Lotz artificial glow by distance of source',[(R,round(float(C[r<R].sum()/C.sum()),2)) for R in(30,60,100,150,200,250)])
