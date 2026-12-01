import re,html
HOSTRE=re.compile(r'^(?:https?:)?//(?:www\.)?mahamprint\.com',re.I)
def clean_href(raw):
    """raw attribute/markdown href -> (internal path or None, cleaned)"""
    u=html.unescape(raw).strip()
    u=u.strip('\\"\' \t')
    if re.fullmatch(r'(?:www\.)?mahamprint\.com/?',u,re.I): return '/'
    m=HOSTRE.match(u)
    if m: u=u[m.end():] or '/'
    elif re.match(r'^(?:www\.)?mahamprint\.com/',u,re.I): u='/'+u.split('/',1)[1]
    if u.startswith('/') and not u.startswith('//'): return u
    return None
HREF=re.compile(r'''(<a\b[^>]*?\bhref=)(["'])(.*?)\2''',re.S|re.I)
MD=re.compile(r'\[([^\]\n]+)\]\(([^)\s]+)\)')
