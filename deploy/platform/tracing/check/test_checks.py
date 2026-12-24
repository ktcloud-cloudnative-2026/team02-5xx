#!/usr/bin/env python3
"""#761 확인 스크립트 시험(클러스터 없이, 표준 라이브러리 unittest).

실행: python3 deploy/platform/tracing/check/test_checks.py -v
"""
import base64
import importlib.util
import io
import json
import os
import subprocess
import unittest
from contextlib import redirect_stdout
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))


def load(name):
    spec = importlib.util.spec_from_file_location(name.replace("-", "_"), os.path.join(HERE, f"{name}.py"))
    m = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(m)
    return m


lc = load("log-compare")
sc = load("scrub-check")

START, END = "2026-12-26T05:00:00Z", "2026-12-26T05:15:00Z"
S = lc.to_ns(START)
LATE = lc.to_ns(END) + 3 * 60 * 1_000_000_000


def loki_body(rows, status="success", rtype="streams"):
    return json.dumps({"status": status, "data": {"resultType": rtype,
                       "result": [{"stream": {}, "values": [[str(t), b] for t, b in rows]}]}})


class FakeResp(io.StringIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


def kubectl_factory(raw_rows, listing="", started="2026-12-26T13:00:00+09:00"):
    def fake(*args):
        if any("state.running.startedAt" in x for x in args):
            return started
        if args[2] == "logs":
            return "".join(f"{ts} {b}\n" for ts, b in raw_rows)
        if args[0] == "get" and args[1] == "--raw":
            if listing is None:
                raise subprocess.CalledProcessError(1, "kubectl", stderr="forbidden")
            return listing
        if "jsonpath={.spec.nodeName}" in args:
            return "t2-prod-w1"
        return "uid-1"
    return fake


def run_lc(raw_rows, loki_rows=None, now=LATE, listing="0.log\n", loki_text=None, start=START, end=END, loki_exc=None,
           started="2026-12-26T13:00:00+09:00"):
    def urlopen(*a, **k):
        if loki_exc:
            raise loki_exc
        return FakeResp(loki_text if loki_text is not None else loki_body(loki_rows))
    buf = io.StringIO()
    with mock.patch.object(lc, "kubectl", kubectl_factory(raw_rows, listing, started)), \
         mock.patch.object(lc, "now_ns", lambda: now), \
         mock.patch.object(lc.urllib.request, "urlopen", urlopen), redirect_stdout(buf):
        code = lc.main(["--pod", "p", "--container", "c", "--start", start, "--end", end])
    return code, buf.getvalue()


RAW = [("2026-12-26T14:01:00.123456789+09:00", "a"), ("2026-12-26T05:02:00Z", "b")]
LOKI = [(lc.to_ns(RAW[0][0]), "a"), (lc.to_ns(RAW[1][0]), "b")]


class LogCompare(unittest.TestCase):
    def test_offset_same_instant(self):
        self.assertEqual(lc.to_ns("2026-12-24T13:56:01.171241448+09:00"), lc.to_ns("2026-12-24T04:56:01.171241448Z"))

    def test_match_with_kst_raw(self):
        self.assertEqual(run_lc(RAW, LOKI)[0], 0)

    def test_missing(self):
        self.assertEqual(run_lc(RAW, LOKI[:1])[0], 1)

    def test_duplicate(self):
        self.assertEqual(run_lc(RAW, LOKI + LOKI[:1])[0], 1)

    def test_empty_both_undecidable(self):
        self.assertEqual(run_lc([], [])[0], 2)

    def test_early_run_undecidable(self):
        self.assertEqual(run_lc(RAW, LOKI, now=lc.to_ns(END))[0], 2)

    def test_limit_undecidable(self):
        rows = [(S + i, "x") for i in range(lc.LIMIT)]
        self.assertEqual(run_lc(RAW, rows)[0], 2)

    def test_loki_http_error_undecidable(self):
        self.assertEqual(run_lc(RAW, loki_exc=OSError("connection refused"))[0], 2)

    def test_loki_status_error_undecidable(self):
        self.assertEqual(run_lc(RAW, loki_text=loki_body(LOKI, status="error"))[0], 2)

    def test_loki_wrong_type_undecidable(self):
        self.assertEqual(run_lc(RAW, loki_text=loki_body(LOKI, rtype="matrix"))[0], 2)

    def test_start_after_end_undecidable(self):
        self.assertEqual(run_lc(RAW, LOKI, start=END, end=START)[0], 2)

    def test_no_timezone_undecidable(self):
        self.assertEqual(run_lc(RAW, LOKI, start="2026-12-26T05:00:00")[0], 2)

    def test_rotation_after_start_undecidable(self):
        self.assertEqual(run_lc(RAW, LOKI, listing="0.log\n0.log.20261226-140500\n")[0], 2)

    def test_old_rotation_ok(self):
        self.assertEqual(run_lc(RAW, LOKI, listing="0.log\n0.log.20261225-090000.gz\n")[0], 0)

    def test_restart_number_files_ok(self):
        # 0.log·1.log는 재시작 번호다(회전 아님). 현재 컨테이너가 구간 전에 시작했으면 판정한다
        self.assertEqual(run_lc(RAW, LOKI, listing="0.log\n1.log\n")[0], 0)

    def test_container_restarted_in_window_undecidable(self):
        self.assertEqual(run_lc(RAW, LOKI, started="2026-12-26T05:05:00Z")[0], 2)

    def test_container_not_running_undecidable(self):
        self.assertEqual(run_lc(RAW, LOKI, started="")[0], 2)

    def test_rotation_unknown_undecidable(self):
        self.assertEqual(run_lc(RAW, LOKI, listing=None)[0], 2)


T = "0123456789abcdef0123456789abcdef"


def kv(k, v):
    return {"key": k, "value": {"stringValue": v}}


def b64(h):
    return base64.b64encode(bytes.fromhex(h)).decode()


def span(sid, name, attrs, tid=T, enc=b64):
    return {"traceId": enc(tid), "spanId": enc(sid), "name": name, "attributes": attrs}


GOOD_SEN = span(sc.SENSITIVE, "GET /check", [kv("http.url", "http://x/check"), kv("url.full", "http://x/check"), kv("note", "email=REDACTED")])
GOOD_NOR = span(sc.NORMAL, "GET /ok", [kv("http.url", "http://x/ok")])


def tempo(*sp):
    return json.dumps({"batches": [{"scopeSpans": [{"spans": list(sp)}]}]})


def judge(trace, resp="{}", otlp=200, tempo_code=200, tid=T):
    return sc.judge(tid, otlp, tempo_code, resp, trace)[0]


class ScrubCheck(unittest.TestCase):
    def test_pass(self):
        self.assertEqual(judge(tempo(GOOD_SEN, GOOD_NOR)), 0)

    def test_pass_hex_and_v2_format(self):
        t = json.dumps({"trace": {"resourceSpans": [{"scopeSpans": [{"spans": [
            span(sc.SENSITIVE, "GET /check", GOOD_SEN["attributes"], enc=lambda h: h),
            span(sc.NORMAL, "GET /ok", GOOD_NOR["attributes"], enc=lambda h: h)]}]}]}})
        self.assertEqual(judge(t), 0)

    def test_query_left_fail(self):
        bad = span(sc.SENSITIVE, "GET /check?email=scrub761@example.invalid", [kv("http.url", "http://x/check?email=scrub761@example.invalid")])
        self.assertEqual(judge(tempo(bad, GOOD_NOR)), 1)

    def test_normal_changed_fail(self):
        self.assertEqual(judge(tempo(GOOD_SEN, span(sc.NORMAL, "GET /ok", [kv("http.url", "http://x/")]))), 1)

    def test_otlp_http_error_undecidable(self):
        self.assertEqual(judge(tempo(GOOD_SEN, GOOD_NOR), otlp=503), 2)

    def test_tempo_404_undecidable(self):
        self.assertEqual(judge("trace not found", tempo_code=404), 2)

    def test_partial_success_undecidable(self):
        self.assertEqual(judge(tempo(GOOD_SEN, GOOD_NOR), resp='{"partialSuccess":{"rejectedSpans":"1"}}'), 2)

    def test_missing_span_undecidable(self):
        self.assertEqual(judge(tempo(GOOD_NOR)), 2)

    def test_duplicate_span_undecidable(self):
        self.assertEqual(judge(tempo(GOOD_SEN, GOOD_NOR, GOOD_NOR)), 2)

    def test_other_trace_undecidable(self):
        self.assertEqual(judge(tempo(GOOD_SEN, GOOD_NOR), tid="f" * 32), 2)

    def test_not_json_undecidable(self):
        self.assertEqual(judge("<html>"), 2)


if __name__ == "__main__":
    unittest.main()
