# Scratch only, never merged. Reads the A B B A pack races and applies the rule stated before the #228 run.
# Per seed: B/A on plaza tick p95 (ticks with at least 4 active riders in 1,600 to 2,100 m) and whole-race mean,
# each arm the mean of its two reps. Pass on both metrics: median of the 8 per-seed ratios <= 1.00, and the pooled
# value of B (all seeds and reps) <= the pooled value of A. Seeds above 1.10 (plaza p95) or 1.05 (mean) are information.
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

pooled = {arm: [] for arm in "ab"}
means = {arm: [] for arm in "ab"}
for arm in "ab":
    for seed in range(1, 9):
        for rep in (1, 2):
            d = json.load(open(f"{out}/{arm}-{seed}-{rep}.json"))
            pooled[arm] += [m for m, n in zip(d["ms"], d["inPlaza"]) if n >= 4]
            means[arm] += d["ms"]
pool = {"plaza p95": (q(pooled["a"], .95), q(pooled["b"], .95)), "whole-race mean": (st.mean(means["a"]), st.mean(means["b"]))}

ok = True
for name, ix, cap in (("plaza p95", 3, 1.10), ("whole-race mean", 6, 1.05)):
    ratios = [r[ix] for r in rows]
    med = st.median(ratios)
    a, b = pool[name]
    passed = med <= 1.0 and b <= a
    ok = ok and passed
    over = [f"seed {r[0]} {r[ix]:.3f}" for r in rows if r[ix] > cap]
    print(f"{name}: median {med:.3f}, pooled A {a:.4f} B {b:.4f} (B/A {b / a:.3f}) -> {'PASS' if passed else 'FAIL'}; "
          f"information: seeds above 1.00 {sum(x > 1.0 for x in ratios)}, above {cap:.2f}: {', '.join(over) or 'none'}")
print("VERDICT", "PASS" if ok else "FAIL")
