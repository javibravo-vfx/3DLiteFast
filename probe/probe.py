import json,urllib.request,concurrent.futures as cf,numpy as np,cv2,os,tempfile
UA={'User-Agent':'3DLiteFast-probe'}
def get(u): return urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=120).read()
def feat(a):
  a=cv2.resize(a,(64,32),interpolation=cv2.INTER_AREA)
  l=np.log(np.maximum(a@np.array([.0722,.7152,.2126],np.float32),1e-4)); l-=l.mean(); return l/np.linalg.norm(l)
refs=dict(np.load('refs.npz'))
assets=json.loads(get('https://api.polyhaven.com/assets?t=hdris'))
def one(s):
  try:
    fl=json.loads(get(f'https://api.polyhaven.com/files/{s}'))
    u=fl['hdri']['1k']['hdr']['url']; b=get(u)
    p=tempfile.mktemp(suffix='.hdr'); open(p,'wb').write(b); a=cv2.imread(p,cv2.IMREAD_UNCHANGED); os.remove(p)
    h4=fl['hdri'].get('4k',{}).get('hdr',{})
    return s,feat(a.astype(np.float32)),h4
  except Exception as e: return s,None,None
F={};H={}
with cf.ThreadPoolExecutor(32) as ex:
  for s,f,h in ex.map(one,list(assets)):
    if f is not None: F[s]=f;H[s]=h
print('got',len(F),'of',len(assets))
for n,r in sorted(refs.items()):
  sc=[]
  for s,f in F.items():
    best=max(float((r*np.roll(f,k,axis=1)).sum()) for k in range(64))
    sc.append((best,s))
  sc.sort(reverse=True)
  s=sc[0][1]
  print('RES',n,json.dumps({'top':[(x,round(v,3)) for v,x in sc[:4]],'url':H[s].get('url'),'size':H[s].get('size'),'md5':H[s].get('md5')}))
