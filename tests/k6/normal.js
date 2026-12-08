// 평상시 시나리오: 메뉴 조회 / 로그인 / 주문 → 결제 (#517 1번 개선 전 기록, 이중화 기준선 공용)
// 주소·계정·비밀번호는 파일에 적지 않고 환경 변수로만 받는다.
//   BASE_URL  접속 주소 (예: 브라우저 주소창의 https://... 부분)
//   ORIGIN    로그인에 허용된 Origin. 생략하면 BASE_URL
//   EMAIL, PASSWORD  CUSTOMER 시험 계정
//   MENU_ID   주문할 메뉴 (필수 옵션이 없고 조리 시간이 짧은 것)
// 주문은 결제까지 하므로 재고가 줄고 조리 대기열이 쌓인다. dev에서만, 공지 후 실행한다.
// DURATION: 평상시 측정은 5m(기본), 장애 시험은 10m. Access 토큰 수명이 15분이라 14분을 넘기지 않는다.
// 장애 중 응답이 멈춰도 요청 발생량이 줄지 않도록 REQUEST_TIMEOUT(기본 10s)과 MAX_VUS(기본 100)를 둔다.
import http from 'k6/http';
import { check, fail } from 'k6';

const BASE = __ENV.BASE_URL;
const ORIGIN = __ENV.ORIGIN || BASE;
const MENU_ID = Number(__ENV.MENU_ID);
const DURATION = __ENV.DURATION || '5m';
const TIMEOUT = __ENV.REQUEST_TIMEOUT || '10s';
const MAX_VUS = Number(__ENV.MAX_VUS || 100);
const MENU_RPS = Number(__ENV.MENU_RPS || 5);
const LOGIN_PER_MIN = Number(__ENV.LOGIN_PER_MIN || 6);
const ORDER_PER_MIN = Number(__ENV.ORDER_PER_MIN || 6);

function arrival(exec, rate, timeUnit) {
  return {
    executor: 'constant-arrival-rate',
    exec,
    rate,
    timeUnit,
    duration: DURATION,
    preAllocatedVUs: 10,
    maxVUs: MAX_VUS,
  };
}

export const options = {
  scenarios: {
    menu: arrival('menu', MENU_RPS, '1s'),
    login: arrival('login', LOGIN_PER_MIN, '1m'),
    order: arrival('order', ORDER_PER_MIN, '1m'),
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max', 'count'],
  // 합격 기준이 아니라, 요청 종류별 수치를 요약에 따로 나오게 하는 용도
  thresholds: {
    'http_req_duration{name:menu-list}': ['max>=0'],
    'http_req_duration{name:menu-detail}': ['max>=0'],
    'http_req_duration{name:login}': ['max>=0'],
    'http_req_duration{name:order-create}': ['max>=0'],
    'http_req_duration{name:order-pay}': ['max>=0'],
    'http_req_failed{name:menu-list}': ['rate>=0'],
    'http_req_failed{name:menu-detail}': ['rate>=0'],
    'http_req_failed{name:login}': ['rate>=0'],
    'http_req_failed{name:order-create}': ['rate>=0'],
    'http_req_failed{name:order-pay}': ['rate>=0'],
  },
};

function params(name, token) {
  const headers = { 'Content-Type': 'application/json', Origin: ORIGIN };
  if (token) headers.Authorization = `Bearer ${token}`;
  return { headers, tags: { name }, timeout: TIMEOUT };
}

function doLogin() {
  const body = JSON.stringify({ email: __ENV.EMAIL, password: __ENV.PASSWORD, rememberMe: false });
  return http.post(`${BASE}/api/v1/auth/login`, body, params('login'));
}

export function setup() {
  if (!BASE || !__ENV.EMAIL || !__ENV.PASSWORD || !MENU_ID) {
    fail('BASE_URL, EMAIL, PASSWORD, MENU_ID를 환경 변수로 지정하세요.');
  }
  const res = doLogin();
  if (res.status !== 200) fail(`로그인 실패: status ${res.status}`);
  return { token: res.json('data.accessToken') };
}

export function menu() {
  const list = http.get(`${BASE}/api/v1/menus`, params('menu-list'));
  check(list, { '메뉴 목록 200': (r) => r.status === 200 });
  const detail = http.get(`${BASE}/api/v1/menus/${MENU_ID}`, params('menu-detail'));
  check(detail, { '메뉴 상세 200': (r) => r.status === 200 });
}

export function login() {
  check(doLogin(), { '로그인 200': (r) => r.status === 200 });
}

export function order(data) {
  const body = JSON.stringify({ items: [{ menuId: MENU_ID, quantity: 1, optionIds: [] }] });
  const created = http.post(`${BASE}/api/v1/orders`, body, params('order-create', data.token));
  if (!check(created, { '주문 생성 201': (r) => r.status === 201 })) return;
  const id = created.json('data.orderId');
  const paid = http.post(`${BASE}/api/v1/orders/${id}/pay`, null, params('order-pay', data.token));
  check(paid, { '결제 200': (r) => r.status === 200 });
}
