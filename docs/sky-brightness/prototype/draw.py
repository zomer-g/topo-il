import sys,json,io,gzip,numpy as np; sys.path.insert(0,'.'); from model import *; from ev import lorenz,lz; from PIL import Image,ImageDraw,ImageFont,features
from scipy.ndimage import zoom,binary_erosion
W=json.load(open('W.json')); n=N0*10**(-.4*(W['nat']-22)); raqm=features.check('raqm')
def he(s):
    if raqm: return s
    import re; t=s[::-1].translate(str.maketrans('()',')(')); return re.sub(r'[0-9A-Za-z][0-9A-Za-z.,+:/ ]*[0-9A-Za-z]|[0-9]',lambda m:m[0][::-1],t)
F=lambda s,b=False:ImageFont.truetype('C:/Windows/Fonts/'+('arialbd.ttf' if b else 'arial.ttf'),s)
S=mag(W['W']*np.load('S_2025.npy'),n); L=np.load('L_2025.npy')/.81; H=np.load('elev.npy')
Z=3; r0,c0=[int(a[0]) for a in ix([33.5],[35.0])]; r1=int(ix([29.4],[35])[0][0]); c0=int(prep.nx/2-95/.9); c1=int(prep.nx/2+95/.9); cut=lambda g:g[r0:r1,c0:c1]
up=lambda g:zoom(cut(g),Z,order=1)
B=[(21.25,'#0b1030','מתחת ל-21.25 ומעלה'),(21.0,'#16306b',''),(20.5,'#1f6f8b',''),(20.0,'#2e9e6b',''),(19.0,'#d9c02f',''),(18.0,'#e8862a',''),(17.0,'#d0402b',''),(0,'#f6d5e6','')]
TXT=['21.25 ומעלה: הכי חשוך אצלנו','21.0 עד 21.25','20.5 עד 21.0','20.0 עד 20.5','19 עד 20','18 עד 19','17 עד 18','מתחת ל-17']
hexrgb=lambda h:tuple(int(h[i:i+2],16) for i in(1,3,5))
def skyimg():
    g=up(S); im=np.zeros(g.shape+(3,),'u1')
    for t,c,_ in B[::-1]: im[g>=t]=hexrgb(c)
    return im
def litimg():
    g=np.clip(np.log10(np.maximum(up(L),.05)/.3)/np.log10(300),0,1)[...,None]; a,b=np.array([8,8,20]),np.array([255,225,140]); return (a+(b-a)*g).astype('u1')
ld=zoom(np.isfinite(cut(H)).astype('f4'),Z,order=1)>.5; edge=ld&~binary_erosion(ld)
C=[('תל אביב',32.07,34.78),('ירושלים',31.78,35.21),('חיפה',32.80,34.99),('באר שבע',31.25,34.79),('מצפה רמון',30.61,34.80),('אילת',29.555,34.95),('בורות לוץ',30.5278,34.6265),('עמאן',31.95,35.9),('קצרין',32.99,35.69),('עין גדי',31.46,35.39)]
def panel(im,title):
    im=im.copy(); im[edge]=(235,235,235); p=Image.fromarray(im); d=ImageDraw.Draw(p)
    for nm,a,o in C:
        r,c=ix([a],[o]); x,y=(int(c[0])-c0)*Z,(int(r[0])-r0)*Z; d.ellipse([x-4,y-4,x+4,y+4],fill='white',outline='black'); d.text((x-8 if nm=='עמאן' else x+8,y-10),he(nm),anchor='ra' if nm=='עמאן' else 'la',font=F(19,True),fill='white',stroke_width=3,stroke_fill='black')
    return p
a,b=panel(litimg(),''),panel(skyimg(),''); w,h=a.size; G=24; im=Image.new('RGB',(2*w+3*G+380,h+130),'white'); d=ImageDraw.Draw(im); im.paste(b,(G+380,90)); im.paste(a,(2*G+380+w,90))
ce=lambda x,y,s,f:d.text((x,y),he(s),font=f,fill='#111',anchor='mm')
ce(G+380+w//2,45,'כמה השמיים בהירים מהקרקע (אומדן, 2025)',F(28,True)); ce(2*G+380+w+w//2,45,'האור שהלוויין רואה (2025)',F(28,True))
d.text((380,110),he('מגניטודות לשניית קשת רבועה'),font=F(20,True),fill='#111',anchor='ra'); d.text((380,138),he('מספר גבוה = שמיים חשוכים'),font=F(19),fill='#333',anchor='ra')
for k,t in enumerate(TXT): y=180+k*40; d.rectangle([346,y,380,y+28],fill=B[k][1],outline='#555'); d.text((336,y+14),he(t),font=F(19),fill='#111',anchor='rm')
for k,t in enumerate(['אב טיפוס: אומדן ממודל, לא מדידה.','בלי הסתרה של הרים.','נתוני האור: EOG, Colorado School','of Mines']): d.text((380,540+k*28),he(t),font=F(18),fill='#444',anchor='ra')
im.save('sky-brightness-israel-2025.png'); print(im.size,raqm)
# scatter
O=json.load(open('obs.json')); A=[(o[0],o[4],o[2],o[3],int(o[1][:4])) for o in O]; S15=np.load('S_2015.npy'); S24=np.load('S_2025.npy'); q=900; im=Image.new('RGB',(q+80,q+150),'white'); d=ImageDraw.Draw(im); X=lambda v:90+(v-15.5)/6.7*(q-60); Y=lambda v:q+20-(v-15.5)/6.7*(q-60)
for k in range(16,23): d.line([X(k),Y(15.5),X(k),Y(22.2)],fill='#e5e5e5'); d.line([X(15.5),Y(k),X(22.2),Y(k)],fill='#e5e5e5'); d.text((X(k),Y(15.5)+8),str(k),font=F(20),fill='#333',anchor='ma'); d.text((X(15.5)-8,Y(k)),str(k),font=F(20),fill='#333',anchor='rm')
d.line([X(15.5),Y(15.5),X(22.2),Y(22.2)],fill='#888',width=2)
for s,v,a,o,y in A:
    j=tuple(c[0] for c in ix([a],[o])); p=float(mag(W['W']*(S24 if y>2020 else S15)[j],n)); col={'ramon':'#1f6f8b','unihedron':'#7a3fa0','gan':'#d0402b'}[s]; e=4 if s=='ramon' else 7; d.ellipse([X(v)-e,Y(p)-e,X(v)+e,Y(p)+e],fill=col,outline='white')
d.text((q//2+70,30),he('אומדן מול מדידות מהקרקע (רובן 2013 עד 2016)'),font=F(28,True),fill='#111',anchor='mm'); d.text((q//2+70,q+75),he('נמדד במד בהירות שמיים (SQM)'),font=F(22),fill='#111',anchor='mm'); d.text((X(15.6),60),he('האומדן של המודל'),font=F(22),fill='#111')
for k,(c,t) in enumerate((('#1f6f8b','מכתש רמון, פקחי רשות הטבע והגנים'),('#d0402b','Globe at Night'),('#7a3fa0','Unihedron'))): x=X(18.9); y=640+34*k; d.ellipse([x,y,x+16,y+16],fill=c); d.text((x+26,y+8),he(t),font=F(20),fill='#111',anchor='lm')
d.text((q//2+70,q+115),he('על הקו: התאמה מלאה. המודל כויל על אותן מדידות.'),font=F(20),fill='#555',anchor='mm'); im.save('model-vs-measurements.png')
