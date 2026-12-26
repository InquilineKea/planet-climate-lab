"""Python twin of web/rad.js: banded two-stream radiation with small k-distributions, fitted to RRTMG (fit.py)."""
import numpy as np
G = 9.81; P0 = 1e5; SIG = 5.670374e-8; DIFF = 1.66
LW_EDGES = np.array([10, 350, 500, 630, 700, 820, 980, 1080, 1180, 1390, 2000, 3250.])
NLW = 11; NG = 4
LW_MAJOR = ['h2o', 'h2o', 'co2', 'co2', 'co2', 'h2o', 'o3', 'h2o', 'ch4', 'h2o', 'co2']
LW_GRAY = [[], [], ['h2o'], ['h2o'], ['h2o'], ['co2'], ['h2o', 'co2'], ['co2'], ['h2o', 'air'], [], ['h2o', 'air']]
SW_EDGES = np.array([0.2, 0.32, 0.5, 0.7, 1.2, 2.4, 100.])  # micrometres
NSW = 6
SW_MAJOR = ['o3', 'o3', 'o3', 'h2o', 'h2o', 'h2o']
SW_NG = [2, 1, 1, 4, 4, 4]
SW_GRAY = [[], [], ['air'], ['air'], ['co2', 'ch4'], ['co2', 'ch4']]
MW = dict(co2=44.01 / 28.97, ch4=16.04 / 28.97, o3=48.0 / 28.97)

def frac_above(x):
    x = np.asarray(x, float)[..., None]; n = np.arange(1, 40.)
    return 15 / np.pi ** 4 * np.sum(np.exp(-n * x) * (x ** 3 / n + 3 * x ** 2 / n ** 2 + 6 * x / n ** 3 + 6 / n ** 4), -1)
def planck_frac(T):  # (..., NLW) share of sigma T^4 in each longwave band
    T = np.asarray(T, float)[..., None]
    fa = frac_above(1.4387769 * LW_EDGES / T); f = fa[..., :-1] - fa[..., 1:]
    return f / f.sum(-1, keepdims=True)
def star_frac(teff):
    fa = frac_above(14387.769 / (SW_EDGES * teff)); f = fa[:-1] - fa[1:]; f[0] += 1 - fa[0] if False else 0
    f = -(fa[1:] - fa[:-1]); return f / f.sum()

# ---- parameter packing ---------------------------------------------------------------------
def lw_layout():
    L = []; 
    for b in range(NLW):
        L += [(f'k{b}_{i}', -6 + 3.5 * i) for i in range(NG)] + [(f'w{b}_{i}', 0.0) for i in range(NG - 1)] + [(f'n{b}', 0.7), (f'c{b}', -9.0)]
        L += [(f'g{b}_{s}', -8.0) for s in LW_GRAY[b]]
    L += [('ngray', 0.7)]
    return L
def sw_layout():
    L = [(f'f{b}', 0.0) for b in range(NSW)] + [(f'r{b}', np.log(0.008569 * lam ** -4)) for b, lam in enumerate([0.3, 0.41, 0.6, 0.9, 1.6, 3.0])]
    for b in range(NSW):
        L += [(f'k{b}_{i}', -6 + 3.0 * i) for i in range(SW_NG[b])] + [(f'w{b}_{i}', 0.0) for i in range(SW_NG[b] - 1)] + [(f'n{b}', 0.5)]
        L += [(f'g{b}_{s}', -10.0) for s in SW_GRAY[b]]
    return L
def unpack(layout, x): return {name: x[i] for i, (name, _) in enumerate(layout)}
def weights(P, b, ng):
    w = np.exp(np.array([0.0] + [P[f'w{b}_{i}'] for i in range(ng - 1)])); return w / w.sum()

def paths(c):
    """absorber masses per layer (kg/m2) for a batch: p, q (..., NL), co2/ch4 vmr scalars per column, o3 vmr per layer"""
    dm = c['dp'] / c.get('g', G)
    return dict(h2o=c['q'] * dm, co2=c['co2'][:, None] * MW['co2'] * dm, ch4=c['ch4'][:, None] * MW['ch4'] * dm * 1e3,
                o3=c['o3'] * MW['o3'] * dm * 1e3, air=dm * 1e-3)

def lw_fluxes(P, c):
    """c: batch dict with p, dp, T, q (B, NL), Ts, co2, ch4 (B), o3 (B, NL), cloud tau_c (B, NL) optional.
       Returns up, down fluxes at interfaces (B, NL+1), index 0 = top."""
    U = paths(c); p = c['p']; T = c['T']; B_, NL = T.shape
    pr = p / P0; e = c['q'] * p / 0.622
    cont = U['h2o'] * (e / 1000.0) * np.exp(1800.0 * (1 / T - 1 / 296.0))
    if 'pfl' not in c:  # Planck emission per band at layer centres, interfaces and the surface (cached: independent of the coefficients)
        Ti = np.concatenate([T[:, :1], 0.5 * (T[:, 1:] + T[:, :-1]), c.get('Tair', c['Ts'])[:, None]], 1)
        c['pfl'] = planck_frac(T) * (SIG * T ** 4)[..., None]; c['pfi'] = planck_frac(Ti) * (SIG * Ti ** 4)[..., None]
        c['pfs'] = planck_frac(c['Ts']) * (SIG * c['Ts'] ** 4)[..., None]
    pfl, pfi, pfs = c['pfl'], c['pfi'], c['pfs']
    up = np.zeros((B_, NL + 1)); dn = np.zeros((B_, NL + 1)); tcl = c.get('tclw')
    for b in range(NLW):
        w = weights(P, b, NG); maj = U[LW_MAJOR[b]] * pr ** P[f'n{b}']
        base = np.exp(P[f'c{b}']) * cont
        for s in LW_GRAY[b]: base = base + np.exp(P[f'g{b}_{s}']) * U[s] * pr ** P['ngray']
        for i in range(NG):
            tau = DIFF * (np.exp(P[f'k{b}_{i}']) * maj + base)
            if tcl is not None: tau = tau + tcl
            t = np.exp(-tau); a = 1 - t; fl = tau / (tau + 0.278)  # linear-in-tau source: opaque layers radiate at their edge temperature
            f = pfs[:, b].copy(); up[:, NL] += w[i] * f
            for l in range(NL - 1, -1, -1): f = f * t[:, l] + (pfl[:, l, b] + fl[:, l] * (pfi[:, l, b] - pfl[:, l, b])) * a[:, l]; up[:, l] += w[i] * f
            f = np.zeros(B_)
            for l in range(NL): f = f * t[:, l] + (pfl[:, l, b] + fl[:, l] * (pfi[:, l + 1, b] - pfl[:, l, b])) * a[:, l]; dn[:, l + 1] += w[i] * f
    return up, dn

def two_stream(tau, om, g, mu):
    """delta-Eddington layer: returns Rdir, Ttot(dir), Rdif, Tdif, Tbeam"""
    f = g * g; tau = (1 - om * f) * tau; om = np.minimum((1 - f) * om / (1 - om * f), 0.999999); g = (g - f) / (1 - f)
    lam = np.sqrt(3 * (1 - om) * (1 - om * g)); u = 1.5 * (1 - om * g) / lam
    d = 1 - lam * lam * mu * mu; d = np.where(np.abs(d) < 1e-4, 1e-4, d)
    al = 0.75 * om * mu * (1 + g * (1 - om)) / d; ga = 0.5 * om * (1 + 3 * g * (1 - om) * mu * mu) / d
    lt = np.minimum(lam * tau, 40.0); ep = np.exp(lt); em = 1 / ep; N = (u + 1) ** 2 * ep - (u - 1) ** 2 * em
    Rdif = (u + 1) * (u - 1) * (ep - em) / N; Tdif = 4 * u / N; tb = np.exp(-np.minimum(tau / mu, 60.0))
    Rdir = (al - ga) * Tdif * tb + (al + ga) * Rdif - (al - ga)
    Ttot = (al + ga) * Tdif + (al - ga) * Rdif * tb - (al + ga - 1) * tb
    return np.clip(Rdir, 0, 1), np.clip(Ttot, tb, 1), Rdif, Tdif, tb

def sw_fluxes(P, c, sfrac=None):
    """c adds mu (B), alb (B, NSW) or (B,), S (B) = TOA flux on a horizontal surface; optional scatterers
       sca = list of (tau, omega, g) each (B, NL, NSW). Returns up, down (B, NL+1)."""
    U = paths(c); p = c['p']; B_, NL = p.shape; pr = p / P0; mu = c['mu'][:, None]
    fr = np.exp(np.array([P[f'f{b}'] for b in range(NSW)])); fr = fr / fr.sum()
    if sfrac is not None: fr = sfrac
    alb = c['alb'] if c['alb'].ndim == 2 else np.repeat(c['alb'][:, None], NSW, 1)
    up = np.zeros((B_, NL + 1)); dn = np.zeros((B_, NL + 1))
    for b in range(NSW):
        ng = SW_NG[b]; w = weights(P, b, ng); maj = U[SW_MAJOR[b]] * pr ** P[f'n{b}']
        base = np.zeros_like(p)
        for s in SW_GRAY[b]: base = base + np.exp(P[f'g{b}_{s}']) * U[s]
        tr = np.exp(P[f'r{b}']) * c['dp'] / P0 * (G / c.get('g', G))
        ts = tr.copy(); tsg = np.zeros_like(tr); text = tr.copy()
        for (tc, oc, gc) in c.get('sca', []): text = text + tc[:, :, b]; ts = ts + oc[:, :, b] * tc[:, :, b]; tsg = tsg + gc[:, :, b] * oc[:, :, b] * tc[:, :, b]
        for i in range(ng):
            tau = np.exp(P[f'k{b}_{i}']) * maj + base + text
            Rdir, Ttot, Rdif, Tdif, tb = two_stream(tau, ts / tau, tsg / ts, mu)
            # reflectivities of everything below each interface
            Rb = np.zeros((B_, NL + 1)); Rbd = np.zeros((B_, NL + 1)); Rb[:, NL] = alb[:, b]; Rbd[:, NL] = alb[:, b]
            for l in range(NL - 1, -1, -1):
                den = 1 - Rdif[:, l] * Rbd[:, l + 1]
                Rb[:, l] = Rdir[:, l] + Tdif[:, l] * ((Ttot[:, l] - tb[:, l]) * Rbd[:, l + 1] + tb[:, l] * Rb[:, l + 1]) / den
                Rbd[:, l] = Rdif[:, l] + Tdif[:, l] ** 2 * Rbd[:, l + 1] / den
            Td = np.ones(B_); Tt = np.ones(B_); Ra = np.zeros(B_); S = c['S'] * fr[b] * w[i]
            for l in range(NL + 1):
                den = 1 - Ra * Rbd[:, l]
                up[:, l] += S * (Td * Rb[:, l] + (Tt - Td) * Rbd[:, l]) / den
                dn[:, l] += S * (Td + ((Tt - Td) + Td * Rb[:, l] * Ra) / den)
                if l < NL:
                    d2 = 1 - Ra * Rdif[:, l]
                    Tt = Td * Ttot[:, l] + ((Tt - Td) + Td * Rdir[:, l] * Ra) * Tdif[:, l] / d2
                    Ra = Rdif[:, l] + Tdif[:, l] ** 2 * Ra / d2; Td = Td * tb[:, l]
    return up, dn
