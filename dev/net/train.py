#!/usr/bin/env python3
"""自己対戦→学習のループ。  python train.py WORKDIR MINUTES [CH BLK]
WORKDIR には build.sh の OUT（selfplay, features.so）を置く。net.bin が最新の重み（float32, hexnet.c の並び）。
CUDA があれば学習は GPU、自己対戦は CPU で同時に進む。環境変数: WORKERS（自己対戦の並列数） DEV（cuda/cpu） LR"""
import sys, os, time, subprocess, ctypes, glob, random, json
import numpy as np, torch, torch.nn as nn, torch.nn.functional as F
WD, MINUTES = sys.argv[1], float(sys.argv[2])
CH = int(os.environ.get('CH', 32)); BLK = int(os.environ.get('BLK', 5)); NF, VH, OWN = 23, 48, 7
DEV = torch.device(os.environ.get('DEV') or ('cuda' if torch.cuda.is_available() else 'cpu')); GPU = DEV.type == 'cuda'
WORKERS = int(os.environ.get('WORKERS', os.cpu_count() - 1 if GPU else 4)); WARMUP = int(os.environ.get('WARMUP', 20000)); VISITS = int(os.environ.get('VISITS', 100))
torch.set_num_threads(2 if GPU else 4)
DQ, DR = [0, 1, 0, -1, -1, 0, 1], [0, 0, 1, 1, 0, -1, -1]
lib = ctypes.CDLL(os.path.join(WD, 'features.so'))

class Geo:
    def __init__(s, size):
        R = (size - 1) // 2; s.R = R; s.w = 2 * R + 1
        P = [(q, r) for r in range(-R, R + 1) for q in range(-R, R + 1) if abs(q + r) <= R]
        ix = {p: i for i, p in enumerate(P)}; s.n = len(P); s.size = size
        s.grid = torch.tensor([(r + R) * s.w + q + R for q, r in P])
        syms = []
        for m in range(12):
            perm = []
            for q, r in P:
                a, b = q, r
                if m >= 6: a, b = b, a
                for _ in range(m % 6): a, b = -b, a + b
                perm.append(ix[(a, b)])
            syms.append(perm)
        s.syms = np.array(syms)      # x'[i] = x[perm[i]]
        s.mask = torch.zeros(s.w * s.w); s.mask[s.grid] = 1; s.mask = s.mask.view(1, 1, s.w, s.w).to(DEV); s.gdev = s.grid.to(DEV)
GEO = {z: Geo(z) for z in (9, 13, 19, 25)}; BYN = {g.n: g for g in GEO.values()}

class HexConv(nn.Module):
    def __init__(s, ci, scale=1.0):
        super().__init__()
        s.w = nn.Parameter(torch.randn(7, ci, CH) * scale * (2 / (7 * min(ci, CH))) ** .5); s.b = nn.Parameter(torch.zeros(CH))
    def forward(s, x):
        cols = [None] * 9
        for k in range(7): cols[(DR[k] + 1) * 3 + DQ[k] + 1] = s.w[k]
        z = torch.zeros_like(s.w[0]); k = torch.stack([c if c is not None else z for c in cols]).permute(2, 1, 0).reshape(CH, -1, 3, 3)
        return F.conv2d(x, k, s.b, padding=1)
class Net(nn.Module):
    def __init__(s):
        super().__init__()
        s.c0 = HexConv(NF); s.c1 = nn.ModuleList(HexConv(CH, .7) for _ in range(BLK)); s.c2 = nn.ModuleList(HexConv(CH, .1) for _ in range(BLK))
        s.p = nn.ParameterList(nn.Parameter(torch.randn(2 * CH, CH) * .02) for _ in range(2))
        s.pol = nn.Linear(CH, 1); s.own = nn.Linear(CH, OWN); s.f1 = nn.Linear(2 * CH, VH); s.f2 = nn.Linear(VH, 7)
        for l in (s.pol, s.own, s.f2): nn.init.normal_(l.weight, std=.02); nn.init.zeros_(l.bias)
    def pool(s, x, m, n):
        return torch.cat([(x * m).sum((2, 3)) / n, (x - (1 - m) * 1e9).amax((2, 3))], 1)
    def forward(s, x, g):
        m = g.mask; x = s.c0(x) * m; j = 0
        for b in range(BLK):
            y = F.relu(x); z = s.c1[b](y)
            if b in (1, 3): z = z + (s.pool(y, m, g.n) @ s.p[j])[:, :, None, None]; j += 1
            x = x + s.c2[b](F.relu(z) * m) * m
        x = F.relu(x); h = s.pool(x, m, g.n); v = x.flatten(2)[:, :, g.gdev].transpose(1, 2)
        o = s.f2(F.relu(s.f1(h)))
        return torch.cat([s.pol(v)[:, :, 0], o[:, 6:]], 1), s.own(v), o[:, :6]
    def flat(s):
        t = [s.c0.w, s.c0.b]
        for b in range(BLK): t += [s.c1[b].w, s.c1[b].b, s.c2[b].w, s.c2[b].b]
        t += list(s.p) + [s.pol.weight.T, s.pol.bias, s.own.weight.T, s.own.bias, s.f1.weight.T, s.f1.bias, s.f2.weight.T, s.f2.bias]
        return t
    def export(s, path):
        a = np.concatenate([p.detach().cpu().reshape(-1).numpy() for p in s.flat()]).astype('<f4')
        assert a.size == lib.fx_nw(), (a.size, lib.fx_nw()); a.tofile(path + '.tmp'); os.replace(path + '.tmp', path); return a

def feats(g, h, b):
    out = np.zeros((len(h), g.n, NF), 'f4'); h = np.ascontiguousarray(h, 'i2'); b = np.ascontiguousarray(b, 'i1')
    lib.fx_batch(g.size, len(h), h.ctypes.data_as(ctypes.c_void_p), b.ctypes.data_as(ctypes.c_void_p), out.ctypes.data_as(ctypes.c_void_p)); return out
def load(path):
    raw = np.fromfile(path, 'u1'); d = {}; i = 0
    rows = {n: [] for n in BYN}
    while i < len(raw):
        n = int(raw[i]) | int(raw[i + 1]) << 8; L = 16 + 3 * n + 1; rows[n].append(i); i += L
    for n, o in rows.items():
        if o: L = 16 + 3 * n + 1; d[n] = raw[np.array(o)[:, None] + np.arange(L)]
    return d
class Buffer:
    def __init__(s): s.d = {n: [] for n in BYN}
    def add(s, d, cap):
        for n, a in d.items():
            s.d[n].append(a)
            while sum(map(len, s.d[n])) > cap[n] and len(s.d[n]) > 1: s.d[n].pop(0)
    def cat(s): s.c = {n: np.concatenate(a) for n, a in s.d.items() if a}
def batch(a, n, bs):
    g = BYN[n]; r = a[np.random.randint(len(a), size=bs)]; h = r[:, :16].copy().view('<i2').copy()
    sy = g.syms[np.random.randint(12, size=bs)]; T = lambda x: np.take_along_axis(x, sy, 1)
    b = T(r[:, 16:16 + n]).view('i1'); own = T(r[:, 16 + n:16 + 2 * n]).view('i1').astype('i8'); pol = r[:, 16 + 2 * n:].astype('f4')
    pol = np.concatenate([T(pol[:, :n]), pol[:, n:]], 1); pol /= pol.sum(1, keepdims=True) + 1e-9
    inv = np.argsort(sy, 1)
    drop = np.random.rand(bs) < .15
    for c in (5, 6):
        l = h[:, c].astype('i8'); h[:, c] = np.where((l >= 0) & ~drop, inv[np.arange(bs), np.maximum(l, 0)], -1)
    pc, t = h[:, 1].astype('i8'), h[:, 2].astype('i8')
    f = feats(g, h, b); ow = np.where(own > 0, (own - t[:, None]) % pc[:, None], 6)
    win = np.zeros((bs, 6), 'f4'); act = np.zeros((bs, 6), 'f4')
    for k in range(6):
        s = (t - 1 + k) % pc + 1; ok = k < pc; act[:, k] = ok & ((h[:, 4] >> s & 1) == 0); win[:, k] = ok * (h[:, 7] >> s & 1) * act[:, k]
    good = win.sum(1) > 0; win /= np.maximum(win.sum(1, keepdims=True), 1)
    x = torch.zeros(bs, NF, g.w * g.w); x[:, :, g.grid] = torch.from_numpy(f).transpose(1, 2)
    return (g, *(t.to(DEV) for t in (x.view(bs, NF, g.w, g.w), torch.from_numpy(pol), torch.from_numpy(ow), torch.from_numpy(win), torch.from_numpy(act), torch.from_numpy(good.astype('f4')))))

if __name__ == '__main__':
    torch.manual_seed(1); net = Net().to(DEV); opt = torch.optim.AdamW(net.parameters(), lr=2e-3, weight_decay=3e-3); ema = Net().to(DEV); ema.load_state_dict(net.state_dict())
    ck = os.path.join(WD, 'ck.pt'); st = {'gen': 0, 'mins': 0.0}; buf = Buffer()
    if os.path.exists(ck):
        c = torch.load(ck, weights_only=False, map_location=DEV); net.load_state_dict(c['net']); ema.load_state_dict(c['ema']); opt.load_state_dict(c['opt']); st = c['st']
    ema.export(WD + '/net.bin')
    # C 側の推論と一致するか
    g = GEO[13]; h = np.zeros((1, 8), 'i2'); h[:, 0] = g.n; h[:, 1] = 3; h[:, 2] = 2; h[:, 5:7] = -1
    b = np.random.randint(0, 4, (1, g.n)).astype('i1'); f = feats(g, h, b); x = torch.zeros(1, NF, g.w ** 2); x[:, :, g.grid] = torch.from_numpy(f).transpose(1, 2)
    with torch.no_grad(): p, o, v = (t.cpu() for t in ema(x.view(1, NF, g.w, g.w).to(DEV), g))
    wt = ema.export(WD + '/net.bin'); P, O, V = np.zeros(g.n + 1, 'f4'), np.zeros((g.n, OWN), 'f4'), np.zeros(6, 'f4'); vp = lambda a: a.ctypes.data_as(ctypes.c_void_p)
    lib.fx_forward(13, vp(wt), vp(f), vp(P), vp(O), vp(V)); print('C/torch diff', abs(P - p[0].numpy()).max(), abs(O - o[0].numpy()).max(), abs(V - v[0].numpy()).max(), flush=True)
    for fn in sorted(glob.glob(WD + '/data/*.bin'))[-160:]:
        try: buf.add(load(fn), {61: 400000, 127: 300000, 271: 150000, 469: 60000})
        except Exception as e: print('skip', fn, e)
    os.makedirs(WD + '/data', exist_ok=True); t0 = time.time()
    def train(until, m):
        wts = {n: len(a) * n for n, a in buf.c.items() if len(a) > 200}
        # データ無しで再開した直後は、少数の局面に過学習しないよう溜まるまで待つ
        if not wts or (m > 6 and sum(map(len, buf.c.values())) < WARMUP): return [0, 0, 0], 0
        lr = 2e-3 if m < 60 else 1.2e-3 if m < 130 else 6e-4 if m < 190 else 2.5e-4
        for q in opt.param_groups: q['lr'] = float(os.environ.get('LR', lr))
        L = torch.zeros(3, device=DEV); k = 0
        while time.time() < until:
            n = random.choices(list(wts), list(wts.values()))[0]; bs = {61: 256, 127: 160, 271: 96, 469: 56}[n]
            g, x, pol, ow, win, act, good = batch(buf.c[n], n, bs)
            p, o, v = net(x, g); lp = -(pol * F.log_softmax(p, 1)).sum(1).mean() + (pol * (pol + 1e-9).log()).sum(1).mean()
            lo = F.cross_entropy(o.reshape(-1, OWN), ow.reshape(-1)); lv = (-(win * F.log_softmax(v - 1e4 * (1 - act), 1)).sum(1) * good).mean()
            loss = lp + 1.5 * lo + lv; opt.zero_grad(); loss.backward(); nn.utils.clip_grad_norm_(net.parameters(), 3.0); opt.step()
            with torch.no_grad():
                for a, c in zip(ema.parameters(), net.parameters()): a.lerp_(c, .004 if m > 3 else .02)
            L += torch.stack([lp, lo, lv]).detach(); k += 1
        return (L / max(1, k)).tolist(), k
    buf.cat()
    while time.time() - t0 < MINUTES * 60:
        g_, m = st['gen'], st['mins']; sec = 20 if m < 6 else 45 if m < 30 else 80
        mix = '1,0.3,0,0' if m < 12 else '1,1,0.15,0.02' if m < 40 else '0.8,1,0.45,0.12'
        vis = 40 if m < 6 else VISITS; t1 = time.time()
        ps = [subprocess.Popen([WD + '/selfplay', WD + '/net.bin', f'{WD}/data/{g_:05d}_{w}.bin', str(sec), str(g_ * 97 + w + 1), mix, str(vis), str(int(m < 15))], stdout=subprocess.PIPE, text=True) for w in range(WORKERS)]
        # GPU があれば自己対戦（CPU）と学習（GPU）を同時に進める
        par = GPU and bool(buf.c)
        if par: L, k = train(t1 + sec, m)
        outs = [p.communicate()[0].strip() for p in ps]; new = 0
        for w in range(WORKERS):
            d = load(f'{WD}/data/{g_:05d}_{w}.bin'); new += sum(len(a) * n / 100 for n, a in d.items())
            big = min(1, .25 + m / 60); buf.add(d, {61: int(400000 * big), 127: int(300000 * big), 271: 150000, 469: 60000})
        buf.cat()
        if not par: L, k = train(time.time() + sec * .75, m)
        st['gen'] += 1; st['mins'] += (time.time() - t1) / 60; ema.export(WD + '/net.bin')
        torch.save({'net': net.state_dict(), 'ema': ema.state_dict(), 'opt': opt.state_dict(), 'st': st}, ck + '.tmp'); os.replace(ck + '.tmp', ck)
        if g_ % 10 == 0: ema.export(f'{WD}/net_{g_:05d}.bin')
        print(f"gen {g_} t={st['mins']:.0f}m steps {k} new {new:.0f} buf { {n: len(a) for n, a in buf.c.items()} } KL {L[0]:.3f} own {L[1]:.3f} win {L[2]:.3f} | {outs[0]}", flush=True)
