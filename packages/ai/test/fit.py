# python3 test/fit.py <files written by forecast.ts> — fits the scoring curves of src/position.ts (SCORE): who scores next
# before the half ends, from what the coach saw as each turn ended. A fifth of the games is left out to check on, and the
# curves in use are checked on the same games, so a new fit has to earn its place.
import json, re, sys, numpy as np
R = [json.loads(l) for f in sys.argv[1:] for l in open(f) if l.rstrip().endswith('}')]
rng = np.random.default_rng(0)
src = open(__file__.replace('test/fit.py', 'src/position.ts')).read()
def now(name):
    m = re.search(name + r': \([^)]*\) => odds\((.*)\),\n', src)[1].replace(' ', '')
    return [float(x) for x in re.findall(r'(?:^|(?<=[+-]))[\d.]+|(?<=\d)$', m) if x] , m
def fit(name, rows, feats, y):
    X = np.array([[1.0] + feats(r) for r in rows]); y = np.array([float(y(r)) for r in rows]); tr = rng.random(len(y)) < .8
    w = np.zeros(X.shape[1])
    for _ in range(60):
        p = 1 / (1 + np.exp(-X[tr] @ w)); g = X[tr].T @ (p - y[tr]) + 1e-2 * w
        w -= np.linalg.solve((X[tr] * (p * (1 - p))[:, None]).T @ X[tr] + 1e-2 * np.eye(len(w)), g)
    toks = re.findall(r'([+-]?)([\d.]+)', now(name)[1].replace('(rows/k)', '')); old = np.array([float(s + v) for s, v in toks])
    loss = lambda v: (lambda q: -(y[~tr] * np.log(q) + (1 - y[~tr]) * np.log(1 - q)).mean())(np.clip(1 / (1 + np.exp(-X[~tr] @ v)), 1e-4, 1 - 1e-4))
    print(f'{name:13s} n {len(y):5d}  loss: in use {loss(old):.4f}, fitted {loss(w):.4f}, guess {loss(np.r_[np.log(y.mean() / (1 - y.mean())), np.zeros(len(w) - 1)]):.4f}\n   ', ' '.join(f'{v:+.3f}' for v in w), ' (was', ' '.join(f'{v:+.3f}' for v in old) + ')')
O = [r for r in R if r['had'] and 'next' in r.get('e', {}) and r['k'] > 0]; K = [r for r in O if not r['lost']]; L = [r for r in O if r['lost']]
fit('kept', [r for r in K if r['e']['can']], lambda r: [r['rows'], min(4, r['e']['need'] / r['k']), r['e']['next'], r['e']['ready'], max(0, r['e']['need'] - r['k'])], lambda r: r['out'] > 0)
fit('keptTheirs', K, lambda r: [r['rows'], r['k']], lambda r: r['out'] < 0)
fit('lost', L, lambda r: [r['rows'], r['k']], lambda r: r['out'] > 0)
fit('lostTheirs', L, lambda r: [r['rows'], r['k']], lambda r: r['out'] < 0)
T = [r for r in R if 'gain' in r.get('e', {}) and r['k'] > 0]; f = lambda r: [19 - r['rows'], r['e']['gain'], r['e']['theirTd'], r['e']['get'], r['e']['reach'], r['k']]
fit('theirBall', T, f, lambda r: r['out'] < 0); fit('theirBallUs', T, f, lambda r: r['out'] > 0)
