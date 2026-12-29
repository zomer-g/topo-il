"""Outlines made light for the map: dp thins a closed ring (Douglas-Peucker), enc writes it as integers
in 1e-5 degrees, the first point whole and then the steps. Used by 30_census_housing.py and
34_crime_build.py."""


def dp(pts, tol):
    """Douglas-Peucker on a closed ring (first == last), keeping at least 4 points."""
    if len(pts) <= 5:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    # split the ring at its farthest point from the start, so a closed ring thins well
    far = max(range(len(pts)), key=lambda i: (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2)
    keep[far] = True
    stack = [(0, far), (far, len(pts) - 1)]
    t2 = tol * tol
    while stack:
        a, b = stack.pop()
        if b - a < 2:
            continue
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        ll = dx * dx + dy * dy
        best, bi = -1, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            if ll == 0:
                d = (px - ax) ** 2 + (py - ay) ** 2
            else:
                t = max(0, min(1, ((px - ax) * dx + (py - ay) * dy) / ll))
                d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2
            if d > best:
                best, bi = d, i
        if best > t2:
            keep[bi] = True
            stack += [(a, bi), (bi, b)]
    out = [p for p, k in zip(pts, keep) if k]
    return out if len(out) >= 4 else pts


def enc(ring):
    q = [(round(x * 1e5), round(y * 1e5)) for x, y in ring]
    out, px, py = [], 0, 0
    for i, (x, y) in enumerate(q):
        if i and x == px and y == py:
            continue
        out += [x - px, y - py] if out else [x, y]
        px, py = x, y
    return out
