#!/usr/bin/env python3
"""#761 Alloy 교체 전후 로그 대조(컨테이너 1개, 고정 구간).

원본(kubectl logs --timestamps)과 Loki(query_range)를 같은 [start, end) 구간으로 받아
(timestamp ns, 원문) 쌍으로 비교한다. 개수와 timestamp만 출력하고 원문은 출력하지 않는다.

사용(t2-prod-cp, 다른 터미널에서 kubectl -n monitoring port-forward svc/loki 3100:3100):
  python3 log-compare.py --pod POD --container C --start 2026-12-26T05:00:00Z --end 2026-12-26T05:15:00Z
  (--start·--end는 Z 또는 +09:00 같은 오프셋을 붙인다)

종료 코드
  0 일치: 누락·추가·중복 0, 원본·Loki 1건 이상, 조회 완전, 회전 없음
  1 불일치: 누락·추가·중복 중 하나라도 있음(조회가 완전할 때만 판정)
  2 판정 불가: 입력 오류, end + 2분 전 실행, Loki 오류·형식 이상, Loki 결과가 LIMIT에 닿음,
    원본·Loki 모두 0건, 구간 안 로그 회전(또는 회전 여부 확인 실패), 구간 시작 이후 컨테이너 (재)시작.
    원인을 고친 뒤 다시 실행한다.
"""
import argparse
import collections
import json
import re
import subprocess
import sys
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

LIMIT = 5000
WAIT_NS = 120 * 1_000_000_000
ROTATED = re.compile(r"\.log\.(\d{8}-\d{6})")


class Undecidable(Exception):
    pass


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


def kubectl(*args):
    return subprocess.run(["kubectl", *args], capture_output=True, text=True, check=True).stdout


def raw_lines(ns, pod, container, start, start_ns, end_ns):
    out = kubectl("-n", ns, "logs", pod, "-c", container, "--timestamps", f"--since-time={start}")
    rows = []
    for line in out.split("\n"):
        if not line:
            continue
        ts, _, body = line.partition(" ")
        t = to_ns(ts)
        if start_ns <= t < end_ns:
            rows.append((t, body))
    return rows


def started_after(ns, pod, container, start_ns):
    # kubectl logs는 현재 컨테이너 로그만 읽는다. 구간 안에서 재시작하면 이전 컨테이너 로그(0.log 등)는 Loki에만 있다.
    jp = f'jsonpath={{.status.containerStatuses[?(@.name=="{container}")].state.running.startedAt}}'
    started = kubectl("-n", ns, "get", "pod", pod, "-o", jp).strip()
    if not started:
        raise Undecidable(f"컨테이너 {container}가 실행 중이 아니거나 이름이 다르다")
    if to_ns(started) >= start_ns:
        raise Undecidable(f"컨테이너가 구간 시작 이후({started})에 (재)시작했다. 이전 컨테이너 로그는 kubectl logs로 읽지 못한다")


def rotated_since(ns, pod, container, start_ns):
    # kubelet 로그 디렉터리에서 회전된 파일(0.log.YYYYMMDD-HHMMSS)을 찾는다.
    # 파일 이름 시각은 노드 시간대라 UTC·KST 두 해석 중 하나라도 start 이후면 회전으로 본다(보수적).
    node = kubectl("-n", ns, "get", "pod", pod, "-o", "jsonpath={.spec.nodeName}")
    uid = kubectl("-n", ns, "get", "pod", pod, "-o", "jsonpath={.metadata.uid}")
    path = f"/api/v1/nodes/{node}/proxy/logs/pods/{ns}_{pod}_{uid}/{container}/"
    try:
        listing = kubectl("get", "--raw", path)
    except subprocess.CalledProcessError as e:
        raise Undecidable(f"로그 회전 여부를 확인하지 못했다(kubelet 로그 목록 조회 실패: {e.stderr.strip()[:120]})")
    hits = []
    for stamp in set(ROTATED.findall(listing)):
        t = datetime.strptime(stamp, "%Y%m%d-%H%M%S")
        for tz in (timezone.utc, timezone(timedelta(hours=9))):
            if int(t.replace(tzinfo=tz).timestamp()) * 1_000_000_000 >= start_ns:
                hits.append(stamp)
                break
    return sorted(hits)


def loki_lines(url, ns, pod, container, start_ns, end_ns):
    q = f'{{namespace="{ns}",pod="{pod}",container="{container}"}}'
    params = urllib.parse.urlencode({
        "query": q, "start": start_ns, "end": end_ns - 1, "limit": LIMIT, "direction": "forward",
    })
    try:
        with urllib.request.urlopen(f"{url}/loki/api/v1/query_range?{params}", timeout=30) as r:
            data = json.load(r)
    except Exception as e:  # 연결 실패·HTTP 오류·JSON 아님
        raise Undecidable(f"Loki 조회 실패: {e}")
    if data.get("status") != "success" or data.get("data", {}).get("resultType") != "streams":
        raise Undecidable(f"Loki 응답 형식 이상: status={data.get('status')} resultType={data.get('data', {}).get('resultType')}")
    rows = []
    for stream in data["data"]["result"]:
        for t, body in stream["values"]:
            rows.append((int(t), body))
    if len(rows) >= LIMIT:
        raise Undecidable(f"Loki 결과가 {LIMIT}건에 닿아 일부만 받았을 수 있다. 구간을 줄여 다시 실행한다.")
    return rows


def now_ns():
    return int(datetime.now(timezone.utc).timestamp() * 1_000_000_000)


def run(a):
    try:
        s, e = to_ns(a.start), to_ns(a.end)
    except ValueError as err:
        raise Undecidable(str(err))
    if s >= e:
        raise Undecidable("start가 end보다 앞서야 한다.")
    if now_ns() < e + WAIT_NS:
        raise Undecidable("end + 2분이 지나지 않았다(Alloy 전송·Loki 반영 대기). 그 뒤에 다시 실행한다.")
    started_after(a.namespace, a.pod, a.container, s)
    rot = rotated_since(a.namespace, a.pod, a.container, s) if not a.skip_rotation_check else []
    if rot:
        raise Undecidable(f"구간 시작 이후 로그 회전이 있었다({', '.join(rot)}). kubectl logs 원본이 모자랄 수 있다.")
    raw = raw_lines(a.namespace, a.pod, a.container, a.start, s, e)
    loki = loki_lines(a.loki, a.namespace, a.pod, a.container, s, e)
    print(f"pod={a.pod} container={a.container} [{a.start}, {a.end})")
    if not raw and not loki:
        raise Undecidable("원본과 Loki 모두 0건이다. 로그가 꾸준히 나오는 컨테이너나 다른 구간으로 다시 실행한다.")
    rc, lc = collections.Counter(raw), collections.Counter(loki)
    missing, extra = rc - lc, lc - rc
    dup = sum(n - 1 for n in lc.values() if n > 1)
    print(f"원본 {len(raw)}  Loki {len(loki)}  누락 {sum(missing.values())}  추가 {sum(extra.values())}  Loki 안 중복 {dup}")
    for label, c in (("누락", missing), ("추가", extra)):
        ts = sorted(t for (t, _), n in c.items() for _ in range(n))[:5]
        if ts:
            print(f"{label} 예(timestamp ns): {ts}")
    return 0 if not missing and not extra and not dup else 1


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--namespace", default="peakorder")
    ap.add_argument("--pod", required=True)
    ap.add_argument("--container", required=True)
    ap.add_argument("--start", required=True, help="예: 2026-12-26T05:00:00Z 또는 2026-12-26T14:00:00+09:00 (포함)")
    ap.add_argument("--end", required=True, help="시작과 같은 형식 (제외). 실행은 end + 2분 이후")
    ap.add_argument("--loki", default="http://localhost:3100")
    ap.add_argument("--skip-rotation-check", action="store_true", help="시험용. 운영 판정에는 쓰지 않는다")
    a = ap.parse_args(argv)
    try:
        code = run(a)
    except Undecidable as err:
        print(f"판정 불가: {err}")
        code = 2
    print("판정:", {0: "일치", 1: "불일치", 2: "판정 불가"}[code])
    return code


if __name__ == "__main__":
    sys.exit(main())
