import json, sys, numpy as np
for t in sys.argv[1:]:
    r = json.load(open(f'/home/ubuntu/sch_{t}.json')); lat = np.array(r['lat']); latE = np.array(r['latE']); M = r['months'][-4:]
    psi = np.mean([m['psi'] for m in M], 0); U1 = np.mean([m['zU1'] for m in M], 0); U0 = np.mean([m['zU0'] for m in M], 0); P = np.mean([m['zP'] for m in M], 0); E = np.mean([m['zE'] for m in M], 0); Ts = np.mean([m['zTs'] for m in M], 0)
    out = []
    for sgn in (1, -1):
        idx = [j for j in range(len(latE)) if sgn * latE[j] > 0]; idx.sort(key=lambda j: abs(latE[j]))
        jm = max(idx[:12], key=lambda j: sgn * psi[j]); pm = psi[jm]; edge = np.nan
        for a, b in zip(idx, idx[1:]):
            if abs(latE[a]) >= abs(latE[jm]) and sgn * psi[b] <= 0.0: edge = latE[a] + (latE[b] - latE[a]) * psi[a] / (psi[a] - psi[b]); break
        hl = [j for j in range(len(lat)) if sgn * lat[j] > 0]; jj = max(hl, key=lambda j: U0[j]); js = max(hl, key=lambda j: U1[j])
        # P - E zero crossing poleward of the subtropical dry zone
        out.append((abs(edge), abs(pm), abs(lat[jj]), U0[jj], abs(lat[js])))
    o = np.mean(out, 0)
    print('%-6s Hadley edge %5.1f deg (N %4.1f S %4.1f)  strength %4.0f  upper jet at %4.1f deg %5.1f m/s  surface westerly max at %4.1f | U0 equator %5.1f | Ts eq %.1f pole %.1f' % (t, o[0], out[0][0], out[1][0], o[1], o[2], o[3], o[4], U0[len(U0)//2], Ts[len(Ts)//2], Ts[0]))
