"""The 2025 annual composite through the same model, against the monthly 2024 input and the measurements."""
import sys,json; sys.path.insert(0,'.'); from model import *; from ev import lorenz,lz
W=json.load(open('W.json')); n=N0*10**(-.4*(W['nat']-22)); W=W['W']; h=np.load('elev.npy')
L=togrid(np.load('a_2025.npy')); S=sky(L,h); np.save('L_2025.npy',L); np.save('S_2025.npy',S)
Ls={'2015':np.load('L_2015.npy'),'2024':np.load('L_2024.npy'),'2025':L}; Ss={'2015':np.load('S_2015.npy'),'2024':np.load('S_2024.npy'),'2025':S}; g=prep.grid()
for nm,a,b,c,d in(('region',26.5,37,29.5,40.5),('Gush Dan',31.9,32.3,34.7,35.0),('Jerusalem',31.7,31.9,35.1,35.35),('Haifa',32.7,32.9,34.9,35.15),('Negev S of 31',29.5,31,34.4,35.3),('Eilat-Aqaba',29.45,29.6,34.9,35.05),('Gaza',31.25,31.55,34.25,34.5),('Amman',31.85,32.1,35.8,36.1),('S Lebanon',33.12,33.5,35.2,35.55)):
    m=(g[0]>a)&(g[0]<b)&(g[1]>c)&(g[1]<d); print('light',nm,[int(v[m].sum()) for v in Ls.values()],'2025/2024 %.2f'%(L[m].sum()/Ls['2024'][m].sum()))
G=lorenz('2024'); m=np.isfinite(h)&(g[0]>29.5)&(g[0]<33.3)&(g[1]>34.25)&(g[1]<35.65); q=22-2.5*np.log10(1+lz(G,g[0][m],g[1][m]))
p={y:mag(W*s[m],n) for y,s in Ss.items()}
print('land 2025-2024 mean %.2f sd %.2f p5 %.2f p95 %.2f'%((d:=p['2025']-p['2024']).mean(),d.std(),*np.percentile(d,[5,95])),'| 2025 vs Lorenz24 mean %.2f sd %.2f corr %.3f'%((p['2025']-q).mean(),(p['2025']-q).std(),np.corrcoef(p['2025'],q)[0,1]),'share >21 %.2f <20 %.2f'%((p['2025']>21).mean(),(p['2025']<20).mean()))
for nm,y,x in(('Tel Aviv',32.07,34.78),('Jerusalem',31.78,35.21),('Haifa',32.80,34.99),('Beer Sheva',31.25,34.79),('Mitzpe Ramon',30.61,34.80),('Borot Lotz',30.5278,34.6265),('Eilat',29.555,34.95),('Hermon',33.30,35.78),('Katzrin',32.99,35.69),('Ein Gedi',31.46,35.39),('Paran',30.3,35.1),('Meron',33.0,35.41)):
    j=tuple(c[0] for c in ix([y],[x])); print(nm,{k:round(float(mag(W*s[j],n)),2) for k,s in Ss.items()},'lorenz24 %.2f'%(22-2.5*np.log10(1+lz(G,[y],[x])[0])))
