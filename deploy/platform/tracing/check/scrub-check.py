#!/usr/bin/env python3
"""#761 Trace 쿼리 제거(#732) 구조 확인.

README 4)의 가짜 span 두 개(spanId ...01 민감, ...02 정상)를 보낸 뒤
OTLP 응답(resp.json)과 Tempo 조회 결과(t.json)를 span별·속성별로 판정한다. 값은 출력하지 않고 판정만 출력한다.

사용: python3 scrub-check.py resp.json t.json
"""
import base64
import json
import sys

SENSITIVE, NORMAL = "0000000000000001", "0000000000000002"


def spans(node):
    # Tempo 응답 형식(batches / trace.resourceSpans)과 관계없이 span 목록을 찾는다.
    if isinstance(node, dict):
        if "spans" in node and isinstance(node["spans"], list):
            yield from node["spans"]
        for v in node.values():
            yield from spans(v)
    elif isinstance(node, list):
        for v in node:
            yield from spans(v)


def span_id(s):
    sid = s.get("spanId", "")
    if len(sid) == 16 and all(c in "0123456789abcdef" for c in sid.lower()):
        return sid.lower()
    return base64.b64decode(sid).hex()


def attrs(s):
    return {a["key"]: next(iter(a["value"].values()), None) for a in s.get("attributes", [])}


def main():
    resp_path, trace_path = sys.argv[1], sys.argv[2]
    ok = True

    def check(name, cond):
        nonlocal ok
        ok &= bool(cond)
        print(f"{'PASS' if cond else 'FAIL'}  {name}")

    raw = open(resp_path).read().strip()
    resp = json.loads(raw) if raw else {}
    ps = resp.get("partialSuccess") or {}
    check("OTLP 응답에 거절된 span 없음(partialSuccess.rejectedSpans 0)", int(ps.get("rejectedSpans", 0) or 0) == 0)

    by_id = {span_id(s): s for s in spans(json.load(open(trace_path)))}
    sen, nor = by_id.get(SENSITIVE), by_id.get(NORMAL)
    check("민감 span이 Tempo에 있음", sen is not None)
    check("정상 span이 Tempo에 있음", nor is not None)
    if sen:
        a = attrs(sen)
        check("민감 span 이름 = 'GET /check'(쿼리 제거)", sen.get("name") == "GET /check")
        check("http.url = 'http://x/check'", a.get("http.url") == "http://x/check")
        check("url.full = 'http://x/check'", a.get("url.full") == "http://x/check")
        check("url.query 속성 없음", "url.query" not in a)
        check("note = 'email=REDACTED'(다른 속성 안전망)", a.get("note") == "email=REDACTED")
    if nor:
        a = attrs(nor)
        check("정상 span 이름 = 'GET /ok'(그대로)", nor.get("name") == "GET /ok")
        check("정상 span http.url = 'http://x/ok'(그대로)", a.get("http.url") == "http://x/ok")
    check("전체 응답에 시험 이메일 표식 0건", "scrub761" not in open(trace_path).read())
    print("판정:", "PASS" if ok else "FAIL")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
