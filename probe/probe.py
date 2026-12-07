import json,urllib.request,io,sys,glob,os,concurrent.futures as cf
import numpy as np
from PIL import Image
UA={'User-Agent':'3DLiteFast-probe'}
def get(u):
  return urllib.request.urlopen(urllib.request.Request(u,headers=UA),timeout=60).read()
assets=json.loads(get('https://api.polyhaven.com/assets?t=hdris'))
print('assets',len(assets))
def feat(im):
  a=np.asarray(im.convert('L').resize((64,32)),dtype=np.float32); a-=a.mean(); return a/ (np.linalg.norm(a)+1e-6)
refs={os.path.basename(f)[4:-4]:feat(Image.open(f)) for f in glob.glob('ref_*.png')}
def thumb(s):
  try:
    return s,feat(Image.open(io.BytesIO(get(f'https://cdn.polyhaven.com/asset_img/thumbs/{s}.png?width=256&height=128'))))
  except Exception as e: return s,None
th={}
with cf.ThreadPoolExecutor(24) as ex:
  for s,f in ex.map(thumb,list(assets)): 
    if f is not None: th[s]=f
print('thumbs',len(th))
out={}
for n,r in sorted(refs.items()):
  sc=[]
  for s,f in th.items():
    # also allow horizontal rotation
    best=max(float((r*np.roll(f,k,axis=1)).sum()) for k in range(0,64,2))
    sc.append((best,s))
  sc.sort(reverse=True); out[n]=sc[:5]; print(n,[(s,round(v,3)) for v,s in sc[:5]])
res={}
for n,top in out.items():
  s=top[0][1]
  fl=json.loads(get(f'https://api.polyhaven.com/files/{s}'))
  h=fl['hdri']['4k']['hdr']; res[n]={'slug':s,'score':top[0][0],'url':h['url'],'size':h['size'],'md5':h.get('md5')}
  Image.open(io.BytesIO(get(f'https://cdn.polyhaven.com/asset_img/thumbs/{s}.png?width=256&height=128'))).save(f'match_{n}.png')
json.dump({'res':res,'top':out},open('result.json','w'),indent=1)
