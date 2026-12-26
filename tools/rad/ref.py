"""Reference fluxes from RRTMG (via climlab) for random columns on the simulator's equal-mass grids.
   /tmp/mm/envs/rad/bin/python ref.py <n> <out.npz>"""
import sys, numpy as np, climlab
from climlab.radiation import RRTMG_LW, RRTMG_SW
G = 9.81
def o3_vmr(p):  # Pa -> volume mixing ratio, analytic mid-latitude-like profile
    return 8e-6 * np.exp(-(np.log(p / 1000.0) / 1.3) ** 2) + 3e-8
def o3_layers(pe):
    out = np.zeros(len(pe) - 1)
    for l in range(len(out)):
        pp = np.linspace(max(pe[l], 20.0), pe[l + 1], 60); out[l] = o3_vmr(pp).mean()
    return out
def qsat(T, p):
    es = 610.78 * np.exp(17.27 * (T - 273.16) / (T - 35.86)); es = np.where(T < 273.16, 610.78 * np.exp(21.875 * (T - 273.16) / (T - 7.66)), es)
    return 0.622 * es / np.maximum(p - 0.378 * es, es)
def column(rng):
    NL = int(rng.choice([8, 12, 20])); ps = float(rng.uniform(0.6e5, 1.05e5))
    pe = np.linspace(0, ps, NL + 1); p = 0.5 * (pe[1:] + pe[:-1])
    Ts = rng.uniform(215, 318); kap = rng.uniform(0.14, 0.26); Tst = rng.uniform(175, 230)
    T = np.maximum(Tst, (Ts - rng.uniform(0, 6)) * (p / ps) ** kap) + rng.normal(0, 2, NL)
    if rng.random() < 0.2: T[-1] -= rng.uniform(0, 12)  # surface inversion
    rh = rng.uniform(0.1, 0.95) * np.clip(rng.uniform(0.3, 1.2, NL), 0, 1)
    q = np.maximum(rh * qsat(T, p), 2e-6); q = np.where(p < 15000, np.minimum(q, 4e-6), q)
    return dict(NL=NL, ps=ps, pe=pe, p=p, T=T, Ts=Ts + rng.normal(0, 3), q=q,
                co2=float(np.exp(rng.uniform(np.log(35e-6), np.log(1.8e-2)))), ch4=float(np.exp(rng.uniform(np.log(0.1e-6), np.log(3e-5)))),
                o3s=float(rng.choice([0, 0.5, 1, 1, 1, 2])), mu=float(rng.uniform(0.08, 1)), alb=float(rng.uniform(0, 0.8)),
                cf=np.zeros(NL), lwp=np.zeros(NL), iwp=np.zeros(NL))
def add_cloud(c, rng):
    NL = c['NL']; l = int(rng.integers(1, NL)); c['cf'][l] = rng.choice([1.0, 1.0, rng.uniform(0.2, 1)])
    w = float(np.exp(rng.uniform(np.log(5), np.log(300))))
    if c['T'][l] < 250: c['iwp'][l] = w * 0.3
    else: c['lwp'][l] = w
def run(c):
    NL = c['NL']
    # climlab assumes the lowest layer ends at 1000 hPa unless the layer edges are given explicitly
    st = climlab.column_state(lev=climlab.domain.axis.Axis(axis_type='lev', points=c['p'] / 100.0, bounds=c['pe'] / 100.0))
    st['Tatm'][:] = c['T']; st['Ts'][:] = c['Ts']
    vmr = dict(CO2=c['co2'], CH4=c['ch4'], N2O=3.2e-7, O2=0.21, CFC11=0., CFC12=0., CFC22=0., CCL4=0., O3=o3_layers(c['pe']) * c['o3s'])
    kw = dict(state=st, specific_humidity=c['q'], absorber_vmr=vmr, cldfrac=c['cf'], clwp=c['lwp'], ciwp=c['iwp'], r_liq=10., r_ice=30.)
    lw = RRTMG_LW(**kw); lw.compute_diagnostics()
    sw = RRTMG_SW(insolation=1360.0 * c['mu'], coszen=c['mu'], albedo=c['alb'], **kw); sw.compute_diagnostics()
    f = lambda x: np.array(x).ravel()
    return dict(lwu=f(lw.LW_flux_up), lwd=f(lw.LW_flux_down), lwuc=f(lw.LW_flux_up_clr), lwdc=f(lw.LW_flux_down_clr),
                swu=f(sw.SW_flux_up), swd=f(sw.SW_flux_down), swuc=f(sw.SW_flux_up_clr), swdc=f(sw.SW_flux_down_clr))
if __name__ == '__main__':
    n = int(sys.argv[1]); rng = np.random.default_rng(int(sys.argv[3]) if len(sys.argv) > 3 else 1); cols = []
    for i in range(n):
        c = column(rng)
        if i % 3 == 2: add_cloud(c, rng)
        c.update(run(c)); cols.append(c)
        if i == 0: print({k: np.round(v, 2) for k, v in c.items() if k in ('lwu', 'lwd', 'swu', 'swd', 'T', 'p')})
    np.savez_compressed(sys.argv[2], cols=np.array(cols, dtype=object))
    print('saved', n)
