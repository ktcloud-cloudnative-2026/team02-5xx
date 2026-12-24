#!/usr/bin/env python3
"""#761 Alloy 교체 전후 로그 대조(컨테이너 1개, 고정 구간).

원본(kubectl logs --timestamps)과 Loki(query_range)를 같은 [start, end) 구간으로 받아
(timestamp ns, 원문) 쌍으로 비교한다. 누락·추가·중복 개수와 timestamp만 출력하고 원문은 출력하지 않는다.

사용(t2-prod-cp, 다른 터미널에서 kubectl -n monitoring port-forward svc/loki 3100:3100):
  python3 log-compare.py --pod POD --container C --start 2026-12-26T05:00:00Z --end 2026-12-26T05:15:00Z
  (--start·--end는 Z 또는 +09:00 같은 오프셋을 붙인다. 종료 코드: 0 일치, 1 누락·추가·중복, 2 판정 불가(0건))

한계: kubectl logs는 현재 로그 파일만 읽는다. 구간 안에서 로그가 회전되면 원본이 모자라 Loki가 "추가"로 보인다.
"""
import argparse
import collections
import json
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timezone

LIMIT = 5000


def to_ns(ts):
    # RFC3339(Nano) → epoch ns. 소수 자릿수가 달라도 정확히 맞춘다.
    # kubectl logs --timestamps는 노드 시간대로 찍으므로(예: +09:00) 오프셋을 UTC로 바꿔 읽는다.
    ts = ts.strip()
    if ts.endswith("Z"):
        body, off = ts[:-1], 0
    elif len(ts) > 6 and ts[-6] in "+-" and ts[-3] == ":":
        body, sign = ts[:-6], (1 if ts[-6] == "+" else -1)
        off = sign * (int(ts[-5:-3]) * 3600 + int(ts[-2:]) * 60)
    else:
        raise ValueError(f"시간대(Z 또는 ±hh:mm)가 없는 시각: {ts}")
    base, frac = body, "0"
    if "." in body:
        base, frac = body.split(".", 1)
    sec = int(datetime.strptime(base, "%Y-%m-%dT%H:%M:%S").replace(tzinfo=timezone.utc).timestamp()) - off
    return sec * 1_000_000_000 + int((frac + "000000000")[:9])


def raw_lines(ns, pod, container, start, start_ns, end_ns):
    out = subprocess.run(
        ["kubectl", "-n", ns, "logs", pod, "-c", container, "--timestamps", f"--since-time={start}"],
        capture_output=True, text=True, check=True,
    ).stdout
    rows = []
    for line in out.split("\n"):
        if not line:
            continue
        ts, _, body = line.partition(" ")
        t = to_ns(ts)
        if start_ns <= t < end_ns:
            rows.append((t, body))
    return rows


def loki_lines(url, ns, pod, container, start_ns, end_ns):
    q = f'{{namespace="{ns}",pod="{pod}",container="{container}"}}'
    params = urllib.parse.urlencode({
        "query": q, "start": start_ns, "end": end_ns - 1, "limit": LIMIT, "direction": "forward",
    })
    with urllib.request.urlopen(f"{url}/loki/api/v1/query_range?{params}", timeout=30) as r:
        data = json.load(r)
    rows = []
    for stream in data["data"]["result"]:
        for t, body in stream["values"]:
            rows.append((int(t), body))
    return rows


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--namespace", default="peakorder")
    ap.add_argument("--pod", required=True)
    ap.add_argument("--container", required=True)
    ap.add_argument("--start", required=True, help="예: 2026-12-26T05:00:00Z 또는 2026-12-26T14:00:00+09:00 (포함)")
    ap.add_argument("--end", required=True, help="시작과 같은 형식 (제외). 실행은 end + 2분 이후에 한다(전송 대기)")
    ap.add_argument("--loki", default="http://localhost:3100")
    a = ap.parse_args()
    s, e = to_ns(a.start), to_ns(a.end)
    now = datetime.now(timezone.utc).timestamp() * 1e9
    if now < e + 120e9:
        print("경고: end + 2분이 지나지 않았다. Loki 전송이 덜 끝났을 수 있다.", file=sys.stderr)
    raw = raw_lines(a.namespace, a.pod, a.container, a.start, s, e)
    loki = loki_lines(a.loki, a.namespace, a.pod, a.container, s, e)
    if len(loki) >= LIMIT:
        print(f"경고: Loki 결과가 {LIMIT}건에 닿았다. 구간을 줄여 다시 실행한다.", file=sys.stderr)
    rc, lc = collections.Counter(raw), collections.Counter(loki)
    missing = rc - lc
    extra = lc - rc
    dup = sum(n - 1 for n in lc.values() if n > 1)
    print(f"pod={a.pod} container={a.container} [{a.start}, {a.end})")
    print(f"원본 {len(raw)}  Loki {len(loki)}  누락 {sum(missing.values())}  추가 {sum(extra.values())}  Loki 안 중복 {dup}")
    for label, c in (("누락", missing), ("추가", extra)):
        ts = sorted(t for (t, _), n in c.items() for _ in range(n))[:5]
        if ts:
            print(f"{label} 예(timestamp ns): {ts}")
    if not raw and not loki:
        print("판정 불가: 원본과 Loki 모두 0건이다. 로그가 꾸준히 나오는 컨테이너나 다른 구간으로 다시 실행한다.")
        sys.exit(2)
    sys.exit(0 if not missing and not extra and not dup else 1)


if __name__ == "__main__":
    main()
