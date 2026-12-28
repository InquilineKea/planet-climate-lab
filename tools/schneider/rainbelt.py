import json, sys, numpy as np
a = 6.371e6
def diag(tag, last=3):
    r = json.load(open(f'/home/ubuntu/sch_{tag}.json')); lat = np.array(r['lat']); latE = np.array(r['latE']); M = r['months'][-last:]
    je = int(np.argmin(abs(latE))); tr = abs(lat) <= 30; w = np.cos(np.radians(lat))
    P = np.mean([m['zP'] for m in M], 0); HA = np.mean([m['HA'] for m in M], 0); psi = np.mean([m['psi'] for m in M], 0)
    cen = (P[tr]**3 * w[tr] * lat[tr]).sum() / (P[tr]**3 * w[tr]).sum(); pk = lat[tr][np.argmax(P[tr])]
    dA = 2 * np.pi * a * a * (np.sin(np.radians(latE[je + 1])) - np.sin(np.radians(latE[je - 1]))); NEI = (HA[je + 1] - HA[je - 1]) * 1e15 / dA
    # energy flux equator: latitude where the atmospheric transport crosses zero, nearest the equator
    z = [latE[j] + (latE[j + 1] - latE[j]) * HA[j] / (HA[j] - HA[j + 1]) for j in range(len(HA) - 1) if HA[j] * HA[j + 1] < 0 and abs(latE[j]) < 40]
    efe = min(z, key=abs) if z else np.nan
    return dict(tag=tag, cen=cen, pk=pk, F0=HA[je], NEI=NEI, th=-np.degrees(HA[je] * 1e15 / (2 * np.pi * a * a * NEI)), efe=efe, P=np.sum(P * w) / w.sum(), Ta=r['g']['Ta'])
if __name__ == '__main__':
    for t in sys.argv[1:]:
        d = diag(t); print('%-8s rain centroid %6.1f peak %6.1f | F0 %6.2f PW  NEI0 %5.1f W/m2 | theory -F0/(a NEI0) %6.1f | energy-flux equator %6.1f | P %.2f Ta %.1f' % (d['tag'], d['cen'], d['pk'], d['F0'], d['NEI'], d['th'], d['efe'], d['P'], d['Ta']))
