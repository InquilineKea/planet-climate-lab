import sys, numpy as np
np.set_printoptions(linewidth=220, suppress=True)
for tag in sys.argv[1:]:
    try: r = np.load('/home/ubuntu/lev_' + tag + '.npy'); x = np.load('/home/ubuntu/levx_' + tag + '.npy'); s = np.load('/home/ubuntu/levs_' + tag + '.npy')
    except Exception as e: print(tag, 'missing'); continue
    nl = r.shape[2]; h = nl // 2; lat = (np.arange(h) + 0.5) * 90 / h
    sym = lambda a: 0.5 * (a[..., h:] + a[..., h - 1::-1]); asym = lambda a: 0.5 * (a[..., h:] - a[..., h - 1::-1])
    us = sym(x[0]); vt = asym(r[1]); uv = asym(r[2]); u = sym(r[4]); th = sym(r[0]); st = max(1, h // 18)
    print('==', tag, ' usfc peak %.1f at %.0f deg; zero crossing %s' % (us.max(), lat[us.argmax()], [round(lat[i]) for i in range(1, h) if us[i - 1] < 0 <= us[i]]))
    print(' lat    ', np.round(lat[::st]).astype(int)); print(' usfc   ', np.round(us[::st]).astype(int)); print(' u L1   ', np.round(u[1][::st]).astype(int))
    print(" v'th' L6", np.round(vt[-2][::st]).astype(int)); print(" u'v' L2 ", np.round(uv[2][::st]).astype(int)); print(' th L4  ', np.round(th[4][::st]).astype(int)); print(' Ta     ', np.round(sym(x[1])[::st]).astype(int))
    for la in (42, 52, 62):
        j = h + int(la / (90 / h)); p = s[0][j][1:]; print('  v L2 wavenumber share at %d:' % la, np.round(100 * p / p.sum()).astype(int))
