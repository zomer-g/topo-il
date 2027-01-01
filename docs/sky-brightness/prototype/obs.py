"""Ground measurements: Ramon Crater survey (pdf table), Unihedron database, Globe at Night. Filters: clear, sun below -18, moon below 0."""
import re,csv,glob,json,math,datetime as D
def altaz(t,la,lo):
    d=(t-D.datetime(2000,1,1,12)).total_seconds()/86400; r=math.radians
    def alt(ra,de):
        st=r((280.46062+360.98564737*d+lo)%360); return math.degrees(math.asin(math.sin(r(la))*math.sin(de)+math.cos(r(la))*math.cos(de)*math.cos(st-ra)))
    eps=r(23.439); g=r(357.529+.98560028*d); L=r(280.459+.98564736*d)+r(1.915)*math.sin(g)+r(.02)*math.sin(2*g)
    sun=alt(math.atan2(math.cos(eps)*math.sin(L),math.cos(L)),math.asin(math.sin(eps)*math.sin(L)))
    l=r(218.316+13.176396*d)+r(6.289)*math.sin(r(134.963+13.064993*d)); b=r(5.128)*math.sin(r(93.272+13.22935*d))
    x,y,z=math.cos(b)*math.cos(l),math.cos(eps)*math.cos(b)*math.sin(l)-math.sin(eps)*math.sin(b),math.sin(eps)*math.cos(b)*math.sin(l)+math.cos(eps)*math.sin(b)
    return sun,alt(math.atan2(y,x),math.asin(z))
out=[];drop=[]
for l in open('raw/web/ramon.txt',encoding='utf8',errors='replace'):
    m=re.match(r'\s*(\d+)-(\d+)-(201\d)\s+(30\.\d{3,5})\s+(3[45]\.\d{3,5})\s+(2[01]\.\d\d)\b',l)
    if m: out.append(('ramon',f'{m[3]}-{int(m[1]):02}-{int(m[2]):02}',float(m[4]),float(m[5]),float(m[6]),''))
n=len(out)
for l in open('raw/uni.csv',encoding='utf8',errors='replace'):
    f=[x.strip() for x in l.split(',')]
    try: v,la,lo=float(f[2]),float(f[5]),float(f[6])
    except: continue
    if 29.3<la<33.4 and 34.2<lo<35.9: 
        (out if f[4]=='clear' and float(f[8])<90 else drop).append(('unihedron',f[0],la,lo,v,f[10]))
for f in sorted(glob.glob('raw/gan/*.csv')):
    for r in csv.DictReader(open(f,encoding='utf8',errors='replace')):
        try: la,lo,v=float(r['Latitude']),float(r['Longitude']),float(r['SQMReading'])
        except: continue
        if not(29.3<la<33.4 and 34.2<lo<35.9): continue
        try: t=D.datetime.fromisoformat(r['LocalDate']+'T'+r['LocalTime'][:5]); t-=D.timedelta(hours=3 if (3,27)<=(t.month,t.day)<=(10,27) else 2); s,m=altaz(t,la,lo)   # the file's own UTC column is wrong for Israel
        except Exception as e: s,m=99,99
        rec=('gan',r['LocalDate']+' '+r['LocalTime'],la,lo,v,(r.get('LocationComment')or'')[:30]+f' sun{s:.0f} moon{m:.0f} {r["CloudCover"]}')
        (out if s<-16 and m<0 and r['CloudCover']=='clear' and 14<v<22.3 else drop).append(rec)
print('ramon',n); [print(x) for x in out[n:]]; print('DROPPED'); [print(x) for x in drop]
json.dump(out,open('obs.json','w'))
