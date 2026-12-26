"""Fit the band coefficients to RRTMG clear-sky fluxes: python fit.py <ref.npz> <lw|sw> <out.json> [start.json] [nfev]"""
import sys, json, numpy as np
from scipy.optimize import least_squares
import scheme as S
from ref import o3_layers
cols = np.load(sys.argv[1], allow_pickle=True)['cols']; kind = sys.argv[2]
def batches(cols, clear=True):
    out = []
    for NL in (8, 12, 20):
        cs = [c for c in cols if c['NL'] == NL and (not clear or c['cf'].max() == 0)]
        if not cs: continue
        st = lambda k: np.array([c[k] for c in cs])
        b = dict(p=st('p'), T=st('T'), q=st('q'), Ts=st('Ts'), co2=st('co2'), ch4=st('ch4'), mu=st('mu'), alb=st('alb'), S=1360.0 * st('mu'),
                 dp=np.array([np.diff(c['pe']) for c in cs]), o3=np.array([o3_layers(c['pe']) * c['o3s'] for c in cs]),
                 ref={k: st(k) for k in ('lwu', 'lwd', 'lwuc', 'lwdc', 'swu', 'swd', 'swuc', 'swdc')})
        out.append(b)
    return out
if __name__ == '__main__':
    bs = batches(cols); layout = S.lw_layout() if kind == 'lw' else S.sw_layout()
    x0 = np.array([v for _, v in layout])
    if len(sys.argv) > 4 and sys.argv[4] != '-':
        prev = json.load(open(sys.argv[4])); x0 = np.array([prev.get(n, v) for n, v in layout])
    def resid(x):
        P = S.unpack(layout, x); r = []
        for b in bs:
            if kind == 'lw': up, dn = S.lw_fluxes(P, b); ru, rd = b['ref']['lwuc'], b['ref']['lwdc']
            else: up, dn = S.sw_fluxes(P, b); ru, rd = b['ref']['swuc'], b['ref']['swdc']
            net = (up - dn) - (ru - rd)
            r += [(up - ru).ravel(), (dn - rd).ravel(), 3 * (up[:, 0] - ru[:, 0]), 3 * (dn[:, -1] - rd[:, -1]), 2 * np.diff(net, axis=1).ravel()]
        return np.concatenate(r)
    r0 = resid(x0); print('start rms', np.sqrt(np.mean(r0 ** 2)))
    nfev = int(sys.argv[5]) if len(sys.argv) > 5 else 60; done = 0
    while done < nfev:  # rounds of 10 evaluations, saving after each so a long fit can be stopped
        sol = least_squares(resid, x0, method='trf', max_nfev=10, x_scale=1.0, verbose=0); done += sol.nfev; x0 = sol.x
        json.dump({k: float(v) for k, v in S.unpack(layout, x0).items()}, open(sys.argv[3], 'w'))
        print(done, 'rms', np.sqrt(np.mean(sol.fun ** 2)), flush=True)
        if sol.status > 0: break
    print('end rms', np.sqrt(np.mean(sol.fun ** 2)), 'nfev', sol.nfev)
    P = S.unpack(layout, sol.x); json.dump({k: float(v) for k, v in P.items()}, open(sys.argv[3], 'w'))
    for b in bs:
        if kind == 'lw': up, dn = S.lw_fluxes(P, b); ru, rd = b['ref']['lwuc'], b['ref']['lwdc']
        else: up, dn = S.sw_fluxes(P, b); ru, rd = b['ref']['swuc'], b['ref']['swdc']
        NL = up.shape[1] - 1
        print(f'NL {NL} n {len(up)}: TOA up rms {np.sqrt(np.mean((up[:, 0] - ru[:, 0]) ** 2)):.2f} bias {np.mean(up[:, 0] - ru[:, 0]):.2f}; sfc down rms {np.sqrt(np.mean((dn[:, -1] - rd[:, -1]) ** 2)):.2f} bias {np.mean(dn[:, -1] - rd[:, -1]):.2f}; layer net-div rms {np.sqrt(np.mean((np.diff(up - dn, axis=1) - np.diff(ru - rd, axis=1)) ** 2)):.2f} W/m2')
