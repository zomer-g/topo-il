"""Cut one monthly VIIRS composite (World Bank Light Every Night, AWS) to the region with range requests."""
import sys,re,io,struct,numpy as np; sys.path.insert(0,'.'); from cog import *; from PIL import Image
from concurrent.futures import ThreadPoolExecutor
ym=sys.argv[1]; keys=re.findall(r'<Key>(.*?)</Key>',open('raw/web/comp.xml').read())
k=[x for x in keys if 'npp_'+ym in x and 'slcorr' in x and 'avg_rade9' in x][0]
s=Src('https://globalnightlight.s3.amazonaws.com/'+k); t=ifds(s,1)[0]; tx=-(-86400//256); px=15/3600
c0=int((29.5+180)/px);c1=int((40.5+180)/px);r0=int((75.0021-37)/px);r1=int((75.0021-26.5)/px)
J=range(c0//256,c1//256+1); I=range(r0//256,r1//256+1); idx={}
for i in I:
    o=val(s,t,324,i*tx+J[0],len(J)); n=val(s,t,325,i*tx+J[0],len(J))
    for q,j in enumerate(J): idx[i,j]=(int(o[q]),int(n[q]))
def tiff(d):
    e=[(256,4,1,256),(257,4,1,256),(258,3,1,32),(259,3,1,5),(262,3,1,1),(273,4,1,0),(277,3,1,1),(278,4,1,256),(279,4,1,len(d)),(339,3,1,3)]
    st=8+2+12*len(e)+4; e=[(a,b,c,st if a==273 else v) for a,b,c,v in e]
    return b'II*\0'+struct.pack('<IH',8,len(e))+b''.join(struct.pack('<HHI',a,b,c)+(struct.pack('<HH',v,0) if b==3 else struct.pack('<I',v)) for a,b,c,v in e)+b'\0'*4+d
def one(ij):
    o,n=idx[ij]
    if not n: return ij,np.zeros((256,256),'f4'),0
    return ij,np.array(Image.open(io.BytesIO(tiff(s._get(o,n))))),n
out=np.zeros((len(I)*256,len(J)*256),'f4'); tot=0
with ThreadPoolExecutor(6) as ex:
    for (i,j),a,n in ex.map(one,idx): out[(i-I[0])*256:][:256,(j-J[0])*256:][:,:256]=a; tot+=n
a=out[r0-I[0]*256:][:r1-r0,c0-J[0]*256:][:,:c1-c0]; np.save(f'm_{ym}.npy',a)
print(ym,a.shape,tot//10**6,'MB',np.percentile(a,[0,5,50,95,99.9]))
