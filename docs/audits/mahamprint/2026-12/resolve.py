import sys,subprocess,json,urllib.parse
from concurrent.futures import ThreadPoolExecutor
def enc(p): return urllib.parse.quote(p,safe="/%?=&#:+,;@!$'()*~-._")
def one(p):
    chain=[];u='https://mahamprint.com'+enc(p)
    for _ in range(6):
        r=subprocess.run(['curl','-s','-o','/dev/null','-m','25','-w','%{http_code} %{redirect_url}',u],capture_output=True,text=True).stdout.split(' ',1)
        code=r[0]; loc=r[1] if len(r)>1 else ''
        chain.append((code,u))
        if code.startswith('3') and loc: u=loc; continue
        break
    return p,chain
paths=open(sys.argv[1]).read().split('\n')
with ThreadPoolExecutor(12) as ex: res=dict(ex.map(one,paths))
json.dump(res,open(sys.argv[2],'w'),ensure_ascii=False,indent=0)
import collections
print(collections.Counter((len(c)-1, c[-1][0]) for c in res.values()))
