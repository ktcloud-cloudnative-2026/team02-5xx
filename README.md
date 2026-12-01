# 5xx — 피크오더(Peak Order)

![피크오더 로고](https://raw.githubusercontent.com/ktcloud-cloudnative-2026/team02-5xx/b14b0fc91842d406fe1a684a06d706c948aa7e27/services/web-frontend/public/images/brand/peakorder-logo-a.png)

> 이 저장소가 프로젝트의 원본입니다. 기획·설계 문서, 코드, 배포 파일, 결정 기록을 관리합니다.
>
> 공통 개발 규칙의 원본은 [CLAUDE.md](CLAUDE.md)입니다. Codex는 [AGENTS.md](AGENTS.md)를 통해 이를 확인합니다.
> 역할은 [역할표](docs/roles.md), 기술 스택은 [기술 스택](docs/tech-stack.md), 협업 절차는 [공통 규칙](docs/conventions.md), 배포 구조는 [deploy](deploy/README.md)를 확인합니다.

## 한 줄 소개

음식점의 피크 시간대에 몰리는 주문을 처리하고, 고객에게 주문 진행 상황과 예상 대기 시간을 보여 주는 주문 서비스입니다.

**팀 협업** · Discord에서 설계와 API 연동을 논의하고, 개발 진행 상황을 공유하며 배포·통합 테스트 일정을 조율했습니다. GitHub 이슈와 PR에는 작업 범위, 리뷰, 변경 이력을 기록했습니다.

## 문서

| 항목 | 링크 |
| --- | --- |
| 기획·설계 문서, 회의록 (Notion) | [Peak Order](https://app.notion.com/p/Peak-Order-35f2f07e947883f88d530131eb2b8f0b?source=copy_link) |
| 주문 시퀀스 다이어그램 (Notion) | [시스템 아키텍처 · 정상 주문 처리](https://app.notion.com/p/4212f07e947881d68870e63ea13092e0) |
| API·이벤트 | [API 문서와 Auth 구현 계약](docs/api/README.md) · [RabbitMQ 이벤트 설계 초안](docs/events/notion-draft.md) |
| ERD 초안 | [현재 초안 · 과거 자료](docs/erd/README.md#notion-설계-초안) |
| 공통 PR CI | [구조 · 서비스 등록 · 로컬 검증](docs/ci.md) |
| 배포·운영 | [Argo CD GitOps](deploy/argocd/README.md) · [장애 대응 런북](docs/runbook.md) |
| 통합 테스트 | [dev 최종 회귀와 prod 배포 확인](docs/integration-test/auth-cicd.md) · [메뉴·프론트엔드](docs/integration-test/menu-frontend.md) |

## 링크

| 항목 | 링크 |
| --- | --- |
| 할 일 보드 (GitHub Projects) | [팀 프로젝트 보드](https://github.com/orgs/ktcloud-cloudnative-2026/projects/12) |
| dev 주소 | [peakorder-dev.jpexstudio.com](https://peakorder-dev.jpexstudio.com/) |
| prod 주소 | [peakorder.jpexstudio.com](https://peakorder.jpexstudio.com/) |
| 대시보드 | [dev Grafana 접속 방법](deploy/platform/monitoring/README.md#확인) |

## 폴더

```
docs/       기획·설계 · 통합 테스트 · 운영 문서
services/   Auth · Menu · Inventory · Order · Payment · Cooking · Web Frontend
deploy/     Kubernetes 매니페스트 · dev/prod Kustomize Overlay · Argo CD
.github/    PR · 이슈 템플릿, CI 워크플로
```
