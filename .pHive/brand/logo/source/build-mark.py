# Clean vector of logo 3.0: a heavy geometric A (two strokes, flat-cut top) with the rose-madder thread
# looping through as the crossbar and leaving the A to a node. Mark, lockups, favicon, and the fold animation.
import sys, os
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont
from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
OUT = sys.argv[1]; os.makedirs(OUT, exist_ok=True)
INK, MAD, PAPER = '#1e2225', '#932c66', '#eaecec'
INK_D, MAD_D = '#e7e9ea', '#e48dbf'
# Geometry in a 120x120 box. Legs are strokes on centre lines, clipped flat at y=20 and y=100.
LEG_W = 10.3
LEFT = ((20.6, 111.6), (60.1, 20.0)); RIGHT = ((99.6, 111.6), (60.1, 20.0))
def ext(a, b, k=1.15):  # extend segment past the apex so the clip makes the flat top
    return (a, (a[0] + (b[0]-a[0])*k, a[1] + (b[1]-a[1])*k))
THREAD = 'M67.5 66.2C58.5 65.4 47.2 67.6 47.4 75.4C47.6 82.6 53.6 84.6 58.2 82.0C65.6 77.8 71.0 66.4 78.2 60.6C82.6 57.0 87.0 55.6 91.2 55.4'
NODE = (95.6, 55.2, 4.6); TW = 4.4
def mark_body(ink=INK, mad=MAD, paper=PAPER, halo=True, thread=None, tw=None, nr=None):
    thread = thread or THREAD; tw = tw or TW; nr = nr or NODE[2]
    l, r = ext(*LEFT), ext(*RIGHT)
    mask = f'<mask id="gap"><rect x="0" y="0" width="120" height="120" fill="#fff"/><path d="{thread}" stroke="#000" stroke-width="{tw+3.2}" stroke-linecap="round" fill="none"/></mask>' if halo else ''
    return f'''<defs><clipPath id="aclip"><rect x="0" y="20" width="120" height="80"/></clipPath>{mask}</defs>
<g {'mask="url(#gap)"' if halo else ''}><g clip-path="url(#aclip)" class="is" stroke="{ink}" stroke-width="{LEG_W}" fill="none">
<path d="M{l[0][0]} {l[0][1]}L{l[1][0]:.2f} {l[1][1]:.2f}"/><path d="M{r[0][0]} {r[0][1]}L{r[1][0]:.2f} {r[1][1]:.2f}"/></g></g>
<path class="ms" d="{thread}" stroke="{mad}" stroke-width="{tw}" stroke-linecap="round" fill="none"/>
<circle class="mf" cx="{NODE[0]}" cy="{NODE[1]}" r="{nr}" fill="{mad}"/>'''
STYLE = f'<style>@media (prefers-color-scheme:dark){{.is{{stroke:{INK_D}}}.if{{fill:{INK_D}}}.ms{{stroke:{MAD_D}}}.mf{{fill:{MAD_D}}}}}</style>'
def word_path(text, size, x0, base):
    f = TTFont('/pantheon/scratch/ariadne/brand/fonts/Jost.ttf'); f = instantiateVariableFont(f, {'wght': 600})
    gs = f.getGlyphSet(); cmap = f.getBestCmap(); upm = f['head'].unitsPerEm; s = size/upm
    pen = SVGPathPen(gs); x = 0
    for ch in text:
        g = cmap[ord(ch)]; tp = TransformPen(pen, (s, 0, 0, -s, x0 + x*s, base)); gs[g].draw(tp); x += gs[g].width
    return pen.getCommands(), x*s
def write(name, body, w, h, vb=None):
    open(f'{OUT}/{name}', 'w').write(f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="{vb or f"0 0 {w} {h}"}" width="{w}" height="{h}">{STYLE}{body}</svg>\n')
write('ariadne-mark.svg', mark_body(), 120, 120, '14 14 92 92')
d, wlen = word_path('Ariadne', 44, 112, 76)
write('ariadne-lockup.svg', mark_body() + f'<path d="{d}" class="if" fill="{INK}"/>', int(112 + wlen + 10), 92, f'14 14 {int(98 + wlen + 10)} 92')
d2, wl2 = word_path('Ariadne', 30, 0, 0)
write('ariadne-lockup-stacked.svg', mark_body() + f'<g transform="translate({60 - wl2/2:.1f} 132)"><path d="{d2}" class="if" fill="{INK}"/></g>', 120, 150, '0 14 120 136')
# favicon: tighter crop, heavier thread, no halo; reads at 16px
fav = mark_body(halo=True, thread='M44 74C58 73 72 63 88.5 56.2', tw=7.5, nr=7.2)
write('favicon.svg', fav, 64, 64, '16 16 88 88')
print('wrote', os.listdir(OUT))
