import sys,json,gzip,re,hashlib,html,urllib.parse,collections
S=sys.argv[1]; sys.path.insert(0,__import__('os').path.dirname(__file__))
from common import clean_href
rows=[json.loads(l) for l in gzip.open(S+'/dump.jsonl.gz','rt',encoding='utf8')]
res=json.load(open(S+'/resolved.json'))
CAT='/categories/printer'
MANUAL={ # 404s
 '/category/134/%DA%AF%D9%88%D8%B4%DB%8C-%D9%85%D9%88%D8%A8%D8%A7%DB%8C%D9%84':'/categories/mobile',
 '/category/135/%D8%B3%D8%A7%D8%B9%D8%AA-%D9%87%D9%88%D8%B4%D9%85%D9%86%D8%AF':'/categories/saathoshmand',
 '/product/1167/%DA%A9%D9%86%D8%B3%D9%88%D9%84-%D8%A8%D8%A7%D8%B2%DB%8C-PlayStation-5':'/categories/game-console',
 '/product/2622/%D8%A7%DB%8C%D8%B1%D9%BE%D8%A7%D8%AF-apple-airpods-2':'/categories/airpods',
 '/product/294/%D9%BE%D8%B1%DB%8C%D9%86%D8%AA%D8%B1-%DA%86%D9%86%D8%AF-%DA%A9%D8%A7%D8%B1%D9%87-CANON-%D9%85%D8%AF%D9%84-I-SENSYS-MF3010':'/products/----canon-imageclass-mf3010',
}
def final(p):
    if p in MANUAL: return MANUAL[p]
    c=res.get(p)
    if c and len(c)>1 and c[-1][0]=='200':
        u=c[-1][1].replace('https://mahamprint.com','') or '/'
        return urllib.parse.unquote(u) if not re.search(r'[^\x00-\x7f]',urllib.parse.unquote(u)) else u
    return p
def nz(a): return re.sub(r'\s+',' ',html.unescape(re.sub('<[^>]+>','',a)).replace('‌',' ')).strip(' ،,.')
BUY={'خرید پرینتر','قیمت پرینتر','خرید پرینتر به سایت مهام پرینت'}
stats=collections.Counter(); log=[]
A=re.compile(r'<a\b([^>]*)>(.*?)</a>',re.S|re.I)
def fix_html(v,slug,is_blog):
    kept=[]  # anchors to CAT kept in this field
    def rep(m):
        attrs,inner=m.group(1),m.group(2)
        hm=re.search(r'''\bhref=(["'])(.*?)\1''',attrs,re.S)
        if not hm: return m.group(0)
        raw=hm.group(2); p=clean_href(raw)
        if p is None: return m.group(0)
        np=final(p)
        malformed = not (raw.startswith('/') or re.match(r'https?://(www\.)?mahamprint\.com/',raw,re.I)) or raw!=raw.strip()
        if np!=p: stats['redirect/404 fixed']+=1
        elif malformed: stats['malformed href fixed']+=1
        anchor=nz(inner)
        if is_blog and anchor in BUY and np.rstrip('/')!=CAT and not np.startswith('/products/'):
            log.append(('retarget',slug,anchor,np)); np=CAT; stats['buy-anchor retargeted to category']+=1
        if is_blog and anchor=='خرید پرینتر لیزری' and np.rstrip('/')==CAT:
            np='/collections/khrid-printrhai-lizri'; stats['laser anchor to laser landing']+=1
        if is_blog and np.rstrip('/')==CAT:
            kept.append(anchor)
            isbuy=anchor=='خرید پرینتر'
            n_buy=sum(1 for a in kept if a=='خرید پرینتر'); n_other=sum(1 for a in kept if a!='خرید پرینتر')
            if (isbuy and n_buy>1) or (not isbuy and n_other>1):
                stats['extra category link unwrapped']+=1; return inner
        changed = np!=p or malformed or 'nofollow' in attrs
        if not changed: return m.group(0)
        if 'nofollow' in attrs: stats['internal nofollow removed']+=1
        na=attrs[:hm.start()]+'href="'+np+'"'+attrs[hm.end():]
        na=re.sub(r'''\s*\b(rel|target)=(["']).*?\2''','',na)
        return '<a'+na+'>'+inner+'</a>'
    return A.sub(rep,v)
MDL=re.compile(r'\[([^\]\n]+)\]\(([^)\s]+)\)')
def fix_md(v):
    def rep(m):
        p=clean_href(m.group(2))
        if p is None: return m.group(0)
        np=final(p)
        if np!=p: stats['redirect/404 fixed (md)']+=1; return '['+m.group(1)+']('+np+')'
        return m.group(0)
    return MDL.sub(rep,v)

def sub1(v,old,new,tag):
    assert v.count(old)==1,(tag,v.count(old)); return v.replace(old,new)

upd=[]  # (table,id,field,old,new,cast)
for r in rows:
    t=r['t']; f=r['f'] or {}
    if t in('MenuItem','FooterItem','Widget','Page'): continue
    for k,v in f.items():
        if not v or not isinstance(v,str) or k in('seoTitle','focusKeyword','h1'): continue
        if k in('faq','features'): continue  # json — no links found there
        nv=fix_html(v,r['slug'],t=='BlogPost')
        nv=fix_md(nv)
        # --- manual edits
        if t=='Category' and r['slug']=='printer':
            if k=='descriptionTop':
                nv=sub1(nv,'[خرید پرینتر](/collections/kharid-printer-se-kare)','خرید پرینتر','top1')
                nv=sub1(nv,'[قیمت پرینتر](/collections/khrid-printrhai-lizri)','قیمت پرینتر','top2')
            if k=='description':
                nv=sub1(nv,'[قیمت پرینتر](https://mahamprint.com/collections/kharid-printer-tak-kare)','قیمت پرینتر','d1')
                nv=sub1(nv,'[خرید پرینتر](https://mahamprint.com/collections/kharid-printer-rangi)','خرید پرینتر','d2')
        if t=='LandingPage' and k=='bodyHtml':
            S_=r['slug']
            if S_=='kharid-printer-se-kare':
                nv=sub1(nv,'برای خرید [پرینتر سه کاره](/categories/printer)،','برای خرید پرینتر سه کاره،','lp')
                nv=nv.rstrip()+'\n\nاگر هنوز بین پرینتر سه کاره، تک کاره و چهارکاره مردد هستید، همه‌ی مدل‌ها را در صفحه‌ی [خرید پرینتر](/categories/printer) کنار هم مقایسه کنید.'
            add={
             'kharid-printer-tak-kare':'برای مقایسه‌ی مدل‌های تک کاره با پرینترهای سه کاره و چهارکاره، صفحه‌ی [خرید پرینتر](/categories/printer) مهام پرینت را ببینید.',
             'kharid-printer-chahar-kare':'همه‌ی مدل‌های تک کاره، سه کاره و چهارکاره با قیمت روز در صفحه‌ی [خرید پرینتر](/categories/printer) کنار هم آمده‌اند.',
             'kharid-printer-rangi':'برای دیدن مدل‌های رنگی و سیاه‌وسفید کنار هم، به صفحه‌ی [خرید پرینتر](/categories/printer) سر بزنید.',
             'kharid-printer-siah-sefid':'اگر چاپ رنگی هم برایتان مهم است، مدل‌های رنگی و سیاه‌وسفید را در صفحه‌ی [خرید پرینتر](/categories/printer) مقایسه کنید.',
             'khrid-printrhai-lizri':'پرینترهای جوهرافشان و سوزنی را هم می‌توانید در صفحه‌ی [انواع پرینتر](/categories/printer) کنار مدل‌های لیزری مقایسه کنید.',
            }.get(S_)
            if add: nv=nv.rstrip()+'\n\n'+add
        if t=='BlogPost' and k=='content' and r['slug'].startswith('rahnmai-khrid-printr-edari'):
            nv=sub1(nv,'<p>برای خرید پرینتر اداری مناسب،','<p>برای <a href="/categories/printer">خرید پرینتر</a> اداری مناسب،','edari')
        if nv!=v: upd.append((t,r['id'],k,v,nv))
# blog stats per article after
json.dump(upd,open(S+'/updates.json','w'),ensure_ascii=False)
print(stats); print(collections.Counter(u[0] for u in upd), len(upd))
for l in log: print(l)
