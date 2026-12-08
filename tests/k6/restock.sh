#!/usr/bin/env bash
# k6 실행 전 재고 확인·보충. 주문 메뉴의 가용 재고가 TARGET(기본 100)보다 적으면 그만큼 더한다.
# 필요: bash, curl, python3, STORE_ADMIN 계정. 비밀번호는 입력받고, 비밀번호·토큰은 명령 인자나 파일에 남기지 않는다.
# 환경 변수: BASE_URL, MENU_ID, ADMIN_EMAIL, ADMIN_PASSWORD(없으면 물어본다), ORIGIN(생략하면 BASE_URL), TARGET
set -euo pipefail

ask() { [ -n "${!1:-}" ] || { printf '%s: ' "$1" >&2; read -r "$1"; }; }
ask BASE_URL
ask MENU_ID
ask ADMIN_EMAIL
[ -n "${ADMIN_PASSWORD:-}" ] || { printf 'ADMIN_PASSWORD: ' >&2; read -rs ADMIN_PASSWORD; echo >&2; }
ORIGIN="${ORIGIN:-$BASE_URL}"
TARGET="${TARGET:-100}"
ITEMS="$BASE_URL/api/v1/admin/inventory/items"

token=$(
  EMAIL_VALUE="$ADMIN_EMAIL" PASSWORD_VALUE="$ADMIN_PASSWORD" python3 -I -c '
import json, os
print(json.dumps({"email": os.environ["EMAIL_VALUE"], "password": os.environ["PASSWORD_VALUE"], "rememberMe": False}))' |
    curl -fsS -m 10 -H 'Content-Type: application/json' -H "Origin: $ORIGIN" --data-binary @- "$BASE_URL/api/v1/auth/login" |
    python3 -I -c 'import json, sys; print(json.load(sys.stdin)["data"]["accessToken"])' 2>/dev/null
) || { echo "로그인 실패: 주소·Origin·관리자 계정을 확인하세요." >&2; exit 1; }
auth() { printf 'Authorization: Bearer %s\n' "$token"; }

# 출력: stockItemId 가용재고
find_item() {
  curl -fsS -m 10 -H @<(auth) "$ITEMS" | MENU="$MENU_ID" python3 -I -c '
import json, os, sys
for item in json.load(sys.stdin)["data"]:
    if str(item["menuId"]) == os.environ["MENU"]:
        print(item["stockItemId"], item["availableQty"])
        break
else:
    sys.exit("메뉴에 연결된 재고 품목이 없습니다: menuId=" + os.environ["MENU"])'
}

found=$(find_item)
read -r id available <<<"$found"
echo "menuId=$MENU_ID stockItemId=$id availableQty=$available (목표 $TARGET)"

if [ "$available" -ge "$TARGET" ]; then
  echo "보충하지 않습니다."
  exit 0
fi

add=$((TARGET - available))
printf '%s개를 더할까요? [y/N] ' "$add"
read -r answer
[ "$answer" = y ] || { echo "취소했습니다."; exit 0; }

curl -fsS -m 10 -o /dev/null -H @<(auth) -H 'Content-Type: application/json' \
  --data-binary "{\"quantity\": $add}" "$ITEMS/$id/adjustments"
found=$(find_item)
echo "보충 후(stockItemId 가용재고): $found"
