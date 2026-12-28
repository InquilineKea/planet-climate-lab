import json, sys, numpy as np
for t in sys.argv[1:]:
    try: r = json.load(open(f'/home/ubuntu/sch_{t}.json'))
    except Exception as e: print(t, 'missing'); continue
    lat = np.array(r['lat']); w = np.cos(np.radians(lat)); w /= w.sum(); M = r['months']
    g = lambda k, mm: float(np.sum(np.mean([m[k] for m in mm], 0) * w))
    P = np.mean([m['zP'] for m in M[-3:]], 0); tr = abs(lat) < 15; ex = abs(lat) > 30
    print('%-8s Ts %6.1f (first 3 mo %6.1f)  P %.2f  E %.2f mm/day | tropics P %.2f  extratropics P %.2f | imbalance %.1f ice %.2f' % (t, g('zTs', M[-3:]), g('zTs', M[:3]), g('zP', M[-3:]), g('zE', M[-3:]), (P*w)[tr].sum()/w[tr].sum(), (P*w)[ex].sum()/w[ex].sum(), r['g']['imbalance'], r['g']['ice']))
