from pathlib import Path
import hashlib,html,json,re

p=Path('public')
pages=[('ko',p/'index.html'),('ja',p/'ja/index.html'),('en',p/'en/index.html')]
expected={
 'ko':'https://info.adeliedraw.com/',
 'ja':'https://info.adeliedraw.com/ja/',
 'en':'https://info.adeliedraw.com/en/',
}
for locale,path in pages:
    assert path.is_file(), path
    text=path.read_text()
    assert re.search(rf'<html\s+lang="{locale}"',text), path
    assert 'noindex' not in text.lower(), path
    canonical=re.search(r'<link rel="canonical" href="([^"]+)">',text)
    assert canonical and canonical.group(1)==expected[locale], (path,canonical.group(1) if canonical else None)
    alternates=dict(re.findall(r'<link rel="alternate" hreflang="([^"]+)" href="([^"]+)">',text))
    assert alternates.get('ja')==expected['ja'] and alternates.get('ko')==expected['ko'] and alternates.get('en')==expected['en'], (path,alternates)
    for required in ('signature','works','products','exhibitions','organizers'):
        assert f'id="{required}"' in text, (path,required)
    assert text.count('class="lang-switch"')==1
    shop={'ko':'https://shop.adeliedraw.com/','ja':'https://jp.adeliedraw.com/','en':'https://en.adeliedraw.com/'}[locale]
    assert 'class="ad-brandbar"' in text and 'href="https://info.adeliedraw.com/" aria-current="page">Info</a>' in text and f'href="{shop}">Shop</a>' in text, (path,'brand bar')
    assert 'font-weight:500' not in (p/'styles.css').read_text(), 'LINE Seed has no 500 weight'
    assert text.count('hreflang="ja"')>=2 and text.count('hreflang="ko"')>=2 and text.count('hreflang="en"')>=2
    ids=set(re.findall(r'\bid="([^"]+)"',text))
    for href in re.findall(r'<a\b[^>]*\bhref="([^"]+)"',text):
        if href.startswith('#'):
            assert href[1:] in ids, (path,href)
    for ref in {html.unescape(x) for x in re.findall(r'(?:\.\./)?assets/[^"\s,>]+\.(?:webp|jpg|jpeg|png|svg)',text,re.I)}:
        while ref.startswith('../'): ref=ref[3:]
        assert (p/ref).is_file(), (path,ref)
    assert text.count('class="piece"')==39 and text.count('class="glass-window')==2 and text.count('class="work"')==11, path
    assert text.count('class="product-category"')==4, path
    stockists=text.split('id="stockists"',1)[1].split('</div>',1)[0]
    assert all(store in stockists for store in ('https://shop.adeliedraw.com/','https://en.adeliedraw.com/','https://jp.adeliedraw.com/')), (path,'official stores in sales channels')
    assert text.count('class="text-link category-shop" href="'+shop+'?category=')==4, (path,'store link per product category')
    assert 'class="sr-only"' not in ''.join(re.findall(r'<a class="image-link"[^>]*>.*?</a>',text)), (path,'image link repeats its aria-label')
    for channel in ('https://app.adeliedraw.com/','https://smartstore.naver.com/adeliedraw','https://www.instagram.com/adelie.draw/','https://x.com/canvaswitch_'):
        assert channel in text, (path, channel)

sitemap=(p/'sitemap.xml').read_text()
for url in expected.values(): assert url in sitemap,url
assert 'performance.js' not in (p/'app.js').read_text()
assert '겨울 풍경' not in (p/'index.html').read_text()
assert (p/'assets').is_dir()
brand=json.loads((p/'brand/MANIFEST.json').read_text())
for name,digest in brand['files'].items():
    assert hashlib.sha256((p/'brand'/name).read_bytes()).hexdigest()==digest,('Edited vendored brand file; sync from adelie-web-design',name)
for icon in ('adelie-app.png','adelie-draw.png','naver-smartstore.png','email.svg','kakao.svg','instagram.svg','x.svg','twenty.svg'):
    assert (p/'assets/icons'/icon).is_file(), icon
print('PASS: 3 locales, brand copy and brand bar, assets/icons, channel links, hreflang/canonical, indexable metadata, anchors, signature archive and sitemap')

pre=(p/'preorder/index.html').read_text()
assert '<html lang="ko">' in pre and 'noindex' in pre, 'preorder page must stay out of search'
assert 'class="ad-brandbar"' in pre and 'href="../brand/adelie-web.css"' in pre, 'preorder brand bar and tokens'
assert 'preorder' not in sitemap, 'preorder page is not in the sitemap'
for f in ('config.js','preorder.js','preorder.css'): assert (p/'preorder'/f).is_file(), f
print('PASS: preorder page (noindex, brand bar, not in sitemap)')

# Direct portfolio links for Creators Circus are separate from the public directory.
circus = p / 'creators-circus'
assert 'creators-circus' not in sitemap
for locale, folder, edition, other in [('ja', circus, 'JP', 'ko/'), ('ko', circus/'ko', 'KR', '')]:
    page = (folder/'index.html').read_text()
    assert f'<html lang="{locale}">' in page and 'content="noindex, nofollow"' in page
    assert 'class="ad-brandbar"' in page and f'href="/creators-circus/{other}"' in page
    assert f'href="/creators-circus/Adeliedraw_CreatorsCircus_{edition}.pdf"' in page
    for ref in re.findall(r'(?:src|href)="(/[^"]+)"', page):
        target = p / ref.lstrip('/')
        assert (target/'index.html' if ref.endswith('/') else target).is_file(), (folder, ref)
    fairs = page.split('class="fairs">', 1)[1].split('</section>', 1)[0]
    assert re.findall(r'<img src="([^"]+)"', fairs) == ['/creators-circus/tokyo.webp']
    assert 'B-137' in fairs and 'J-01' in fairs
assert not any(f.suffix.lower() in {'.psd', '.zip'} for f in circus.rglob('*'))
print('PASS: Creators Circus (JA/KO pages, links, Tokyo booth, noindex)')
