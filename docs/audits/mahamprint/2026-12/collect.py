import sys,json,gzip,re
sys.path.insert(0,sys.argv[2]); from common import *
paths=set()
for l in gzip.open(sys.argv[1],'rt',encoding='utf8'):
  r=json.loads(l)
  for k,v in (r['f'] or {}).items():
    if not v: continue
    for _,_,h in HREF.findall(v):
      p=clean_href(h); 
      if p: paths.add(p)
    for _,h in MD.findall(v):
      p=clean_href(h)
      if p: paths.add(p)
open(sys.argv[3],'w').write('\n'.join(sorted(paths)))
print(len(paths))
