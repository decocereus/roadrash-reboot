# Scratch only, never merged. Reads the A B B A pack races and applies the agreed rule.
# Per seed: B/A on plaza tick p95 (ticks with at least 4 active riders in 1,600 to 2,100 m) and whole-race mean,
# each arm the mean of its two reps. Pass on both metrics: median of the 8 ratios <= 1.00, at most 4 seeds above 1.00,
# no seed above 1.10 (plaza p95) or 1.05 (mean).
import json, statistics as st, sys

out = sys.argv[1]


def q(a, p):
    a = sorted(a)
    return a[min(len(a) - 1, int(p * len(a)))]


def read(arm, seed, rep):
    d = json.load(open(f"{out}/{arm}-{seed}-{rep}.json"))
    plaza = [m for m, n in zip(d["ms"], d["inPlaza"]) if n >= 4]
    return q(plaza, 0.95), st.mean(d["ms"]), len(plaza), len(d["ms"])


rows = []
for seed in range(1, 9):
    a = [read("a", seed, r) for r in (1, 2)]
    b = [read("b", seed, r) for r in (1, 2)]
    ap, am = st.mean(x[0] for x in a), st.mean(x[1] for x in a)
    bp, bm = st.mean(x[0] for x in b), st.mean(x[1] for x in b)
    rows.append((seed, ap, bp, bp / ap, am, bm, bm / am, a[0][2], b[0][2], a[0][3], b[0][3]))

print("seed  A plaza p95  B plaza p95  ratio   A mean   B mean   ratio  plaza ticks A/B  race ticks A/B")
for r in rows:
    print(f"{r[0]:4d}  {r[1]:10.4f}  {r[2]:10.4f}  {r[3]:6.3f}  {r[4]:7.4f}  {r[5]:7.4f}  {r[6]:6.3f}  {r[7]:6d}/{r[8]:<6d}  {r[9]:6d}/{r[10]}")

ok = True
for name, ix, cap in (("plaza p95", 3, 1.10), ("whole-race mean", 6, 1.05)):
    ratios = [r[ix] for r in rows]
    med, above, worst = st.median(ratios), sum(x > 1.0 for x in ratios), max(ratios)
    passed = med <= 1.0 and above <= 4 and worst <= cap
    ok = ok and passed
    print(f"{name}: median {med:.3f}, seeds above 1.00: {above}, worst {worst:.3f} (cap {cap:.2f}) -> {'PASS' if passed else 'FAIL'}")

pooled = {arm: [] for arm in "ab"}
means = {arm: [] for arm in "ab"}
for arm in "ab":
    for seed in range(1, 9):
        for rep in (1, 2):
            d = json.load(open(f"{out}/{arm}-{seed}-{rep}.json"))
            pooled[arm] += [m for m, n in zip(d["ms"], d["inPlaza"]) if n >= 4]
            means[arm] += d["ms"]
print(f"pooled, information only: plaza p95 A {q(pooled['a'], .95):.4f} B {q(pooled['b'], .95):.4f}; "
      f"race mean A {st.mean(means['a']):.4f} B {st.mean(means['b']):.4f}")
print("VERDICT", "PASS" if ok else "FAIL")
