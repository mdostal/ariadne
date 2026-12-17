# A perfect maze (one route only) whose solution traces a capital A, with the crossbar as a dead-end spur.
import random, sys, json
INK, MAD, PAPER = '#1e2225', '#932c66', '#eaecec'

def a_path(n):
    # cells (c,r), r=0 top. Legs step inward toward an apex at the top; symmetric.
    mid = n // 2; cols = mid - 1; rise = n - 1
    steps = [rise // cols + (1 if i < rise % cols else 0) for i in range(cols)]
    left = []; c, r = 1, n - 1
    left.append((c, r))
    for i, k in enumerate(steps):
        for _ in range(k): r -= 1; left.append((c, r))
        if i < cols - 1: c += 1; left.append((c, r))
    apex = [(mid, 0)]
    right = [(n - 1 - x, y) for (x, y) in reversed(left)]
    return left + apex + right

def build(n, seed, spur_row):
    path = a_path(n)
    inpath = set(path)
    edges = set()
    for a, b in zip(path, path[1:]): edges.add(frozenset((a, b)))
    visited = set(path)
    # crossbar spur: from the left-leg cell on spur_row, go right until one short of the right leg
    lc = min(c for (c, r) in path if r == spur_row); rc = max(c for (c, r) in path if r == spur_row)
    spur = [(lc, spur_row)]
    for c in range(lc + 1, rc - 1 + 1):
        if (c, spur_row) in inpath: break
        spur.append((c, spur_row))
    spur = spur if spur[-1][0] < rc - 0 else spur[:-1]
    for a, b in zip(spur, spur[1:]): edges.add(frozenset((a, b))); visited.add(b)
    knowledge = spur[-1]
    # grow the rest as a random spanning tree (randomized Prim) from everything carved so far
    rnd = random.Random(seed)
    frontier = []
    def nb(c):
        x, y = c
        for d in ((1,0),(-1,0),(0,1),(0,-1)):
            q = (x+d[0], y+d[1])
            if 0 <= q[0] < n and 0 <= q[1] < n: yield q
    for v in list(visited):
        for q in nb(v):
            if q not in visited: frontier.append((v, q))
    while frontier:
        i = rnd.randrange(len(frontier)); v, q = frontier.pop(i)
        if q in visited: continue
        visited.add(q); edges.add(frozenset((v, q)))
        for w in nb(q):
            if w not in visited: frontier.append((q, w))
    return path, spur, knowledge, edges

def svg(n, path, spur, knowledge, edges, size=512, wall=None, thread=None, anim=False, wordmark=False):
    m = 28; cell = (size - 2*m) / n
    wall = wall or max(5, cell*0.22); thread = thread or cell*0.46
    X = lambda c: m + c*cell; Y = lambda r: m + r*cell
    lines = []
    # internal walls: between neighbours with no edge
    for c in range(n):
        for r in range(n):
            if c+1 < n and frozenset(((c,r),(c+1,r))) not in edges: lines.append((X(c+1), Y(r), X(c+1), Y(r+1)))
            if r+1 < n and frozenset(((c,r),(c,r+1))) not in edges: lines.append((X(c), Y(r+1), X(c+1), Y(r+1)))
    # outer frame with gaps under the entrance (first path cell) and exit (last)
    ent, ex = path[0], path[-1]
    lines.append((X(0), Y(0), X(n), Y(0)))
    lines.append((X(0), Y(0), X(0), Y(n)))
    lines.append((X(n), Y(0), X(n), Y(n)))
    for c in range(n):
        if c not in (ent[0], ex[0]): lines.append((X(c), Y(n), X(c+1), Y(n)))
    walls = ''.join(f'M{a:.1f} {b:.1f}L{c:.1f} {d:.1f}' for a,b,c,d in lines)
    cx = lambda p: (X(p[0]) + cell/2, Y(p[1]) + cell/2)
    pts = [(cx(path[0])[0], Y(n) + m*0.9)] + [cx(p) for p in path] + [(cx(path[-1])[0], Y(n) + m*0.9)]
    main = 'M' + 'L'.join(f'{x:.1f} {y:.1f}' for x,y in pts)
    sp = 'M' + 'L'.join(f'{cx(p)[0]:.1f} {cx(p)[1]:.1f}' for p in spur)
    kx, ky = cx(knowledge)
    W = size + (int(size*1.55) if wordmark else 0)
    word = f'<text x="{size+size*0.02:.0f}" y="{size*0.6:.0f}" font-family="Jost, Futura, Century Gothic, sans-serif" font-weight="600" font-size="{size*0.30:.0f}" fill="{INK}">Ariadne</text>' if wordmark else ''
    a = ''
    if anim:
        a = '''<style>
.t{stroke-dasharray:var(--L);stroke-dashoffset:var(--L);animation:draw 2.6s cubic-bezier(.6,0,.3,1) .3s forwards}
.s{stroke-dasharray:var(--S);stroke-dashoffset:var(--S);animation:draw .5s ease-out 1.25s forwards}
.k{transform-origin:center;transform-box:fill-box;transform:scale(0);animation:pop .35s cubic-bezier(.3,1.6,.5,1) 1.7s forwards}
@keyframes draw{to{stroke-dashoffset:0}}@keyframes pop{to{transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.t,.s,.k{animation:none;stroke-dashoffset:0;transform:none}}
</style>'''
    L = sum(((x2-x1)**2+(y2-y1)**2)**.5 for (x1,y1),(x2,y2) in zip(pts, pts[1:]))
    S = cell * (len(spur)-1)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {W} {size}" width="{W}" height="{size}">{a}
<rect x="0" y="0" width="{size}" height="{size}" rx="{size*0.06:.0f}" fill="{PAPER}"/>
<path d="{walls}" stroke="{INK}" stroke-width="{wall:.1f}" stroke-linecap="square" fill="none"/>
<path class="t" style="--L:{L:.0f}" d="{main}" stroke="{MAD}" stroke-width="{thread:.1f}" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
<path class="s" style="--S:{S:.0f}" d="{sp}" stroke="{MAD}" stroke-width="{thread:.1f}" stroke-linecap="round" fill="none"/>
<circle class="k" cx="{kx:.1f}" cy="{ky:.1f}" r="{cell*0.36:.1f}" fill="{MAD}"/>
{word}</svg>'''

if __name__ == '__main__':
    out = sys.argv[1]
    for name, n, spur_row, seed in [('a', 11, 6, 7), ('b', 11, 6, 21), ('c', 13, 8, 5), ('d', 9, 4, 3)]:
        p, s, k, e = build(n, seed, spur_row)
        for suffix, kw in [('', {}), ('-anim', {'anim': True}), ('-word', {'wordmark': True})]:
            open(f'{out}/maze-{name}{suffix}.svg', 'w').write(svg(n, p, s, k, e, **kw))
        print(name, n, 'path', len(p), 'spur', len(s))
