#!/usr/bin/env python3
"""#761 Trace 쿼리 제거(#732) 구조 확인.

README 4)의 가짜 span 두 개(spanId ...01 민감, ...02 정상)를 보낸 뒤 판정한다. 값은 출력하지 않는다.

사용: python3 scrub-check.py --trace-id T --otlp-code 200 --tempo-code 200 resp.json t.json
  --otlp-code: OTLP 전송 HTTP 상태(curl -w '%{http_code}'), --tempo-code: Tempo 조회 HTTP 상태

종료 코드: 0 PASS, 1 FAIL(쿼리가 남거나 정상 span이 바뀜), 2 판정 불가(HTTP 실패, 응답 형식 이상, span 없음·중복, 다른 trace)
"""
import argparse
import base64
import json
import sys

SENSITIVE, NORMAL = "0000000000000001", "0000000000000002"


def spans(node):
    # Tempo 응답 형식(batches / trace.resourceSpans)과 관계없이 span 목록을 찾는다.
    if isinstance(node, dict):
        if isinstance(node.get("spans"), list):
            yield from node["spans"]
        for k, v in node.items():
            if k != "spans":
                yield from spans(v)
    elif isinstance(node, list):
        for v in node:
            yield from spans(v)


def to_hex(v, size):
    v = v or ""
    if len(v) == size * 2 and all(c in "0123456789abcdef" for c in v.lower()):
        return v.lower()
    try:
        return base64.b64decode(v, validate=True).hex()
    except Exception:
        return ""


def attrs(s):
    return {a["key"]: next(iter(a["value"].values()), None) for a in s.get("attributes", [])}


def judge(trace_id, otlp_code, tempo_code, resp_text, trace_text):
    out = []
    if otlp_code != 200:
        return 2, [f"판정 불가: OTLP 전송 HTTP {otlp_code}(200이어야 함). 파일을 지우고 다시 보낸다"]
    if tempo_code != 200:
        return 2, [f"판정 불가: Tempo 조회 HTTP {tempo_code}(200이어야 함). 15초 더 기다려 다시 조회한다"]
    try:
        resp = json.loads(resp_text) if resp_text.strip() else {}
        trace = json.loads(trace_text)
    except json.JSONDecodeError:
        return 2, ["판정 불가: 응답이 JSON이 아니다"]
    if not isinstance(resp, dict) or not isinstance(trace, dict):
        return 2, ["판정 불가: 응답 형식 이상"]
    ps = resp.get("partialSuccess") or {}
    rejected = int(ps.get("rejectedSpans", 0) or 0)
    all_spans = list(spans(trace))
    ids = [to_hex(s.get("spanId"), 8) for s in all_spans]
    tids = {to_hex(s.get("traceId"), 16) for s in all_spans}
    if rejected:
        return 2, [f"판정 불가: OTLP가 span {rejected}개를 거절했다(partialSuccess)"]
    if tids != {trace_id.lower()}:
        return 2, ["판정 불가: Tempo 응답이 보낸 trace가 아니다(trace ID 불일치 또는 span 없음)"]
    if sorted(ids) != [SENSITIVE, NORMAL]:
        return 2, [f"판정 불가: span이 정확히 두 개(...01, ...02)여야 한다. 받은 span {len(ids)}개"]
    by_id = dict(zip(ids, all_spans))
    sen, nor = by_id[SENSITIVE], by_id[NORMAL]
    a, b = attrs(sen), attrs(nor)
    checks = [
        ("OTLP 거절 span 0(partialSuccess)", True),
        ("trace ID 일치, span 2개(민감·정상 각 1개)", True),
        ("민감 span 이름 = 'GET /check'(쿼리 제거)", sen.get("name") == "GET /check"),
        ("http.url = 'http://x/check'", a.get("http.url") == "http://x/check"),
        ("url.full = 'http://x/check'", a.get("url.full") == "http://x/check"),
        ("url.query 속성 없음", "url.query" not in a),
        ("note = 'email=REDACTED'(다른 속성 안전망)", a.get("note") == "email=REDACTED"),
        ("정상 span 이름 = 'GET /ok'(그대로)", nor.get("name") == "GET /ok"),
        ("정상 span http.url = 'http://x/ok'(그대로)", b.get("http.url") == "http://x/ok"),
        ("전체 응답에 시험 이메일 표식 0건", "scrub761" not in trace_text),
    ]
    ok = all(c for _, c in checks)
    out = [f"{'PASS' if c else 'FAIL'}  {n}" for n, c in checks]
    return (0 if ok else 1), out


def main(argv=None):
    ap = argparse.ArgumentParser()
    ap.add_argument("--trace-id", required=True)
    ap.add_argument("--otlp-code", type=int, required=True)
    ap.add_argument("--tempo-code", type=int, required=True)
    ap.add_argument("resp")
    ap.add_argument("trace")
    a = ap.parse_args(argv)
    try:
        resp_text, trace_text = open(a.resp).read(), open(a.trace).read()
    except OSError as e:
        resp_text = trace_text = None
        code, lines = 2, [f"판정 불가: 파일을 읽지 못했다({e})"]
    if resp_text is not None:
        code, lines = judge(a.trace_id, a.otlp_code, a.tempo_code, resp_text, trace_text)
    print("\n".join(lines))
    print("판정:", {0: "PASS", 1: "FAIL", 2: "판정 불가"}[code])
    return code


if __name__ == "__main__":
    sys.exit(main())
