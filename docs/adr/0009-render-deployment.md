# ADR-0009. Render 백엔드 배포 방식

- 상태: 승인 (실제 Render에서 검증 전)
- 일자: 2026-12-31

## 배경

[ADR-0006](0006-free-hosting-and-environments.md)에 따라 API를 Render Free에 배포한다. CI를 통과하지 않은 커밋이 배포되면 안 되고, 설정은 저장소에서 검토할 수 있어야 한다. API는 표준 Docker 이미지라 다른 호스팅으로 옮길 수 있어야 한다.

## 결정

- 기존 [Dockerfile](../../Dockerfile)을 Render가 빌드한다. 이미지 저장소와 배포 secret을 추가하지 않는다.
- 설정은 [render.yaml](../../render.yaml)(Render Blueprint)에 둔다. 호스팅 전용 파일은 이것 하나이며 애플리케이션 코드와 Dockerfile은 이 파일에 의존하지 않는다.
- 배포는 `autoDeployTrigger: checksPass`로 GitHub 검사 통과 뒤에만 한다.
- Blueprint의 **Auto Sync는 끈다.** 켜 두면 `render.yaml`을 바꾼 push가 검사와 관계없이 반영될 수 있다.
- 비밀값은 `sync: false`로 두고 Render Dashboard에만 입력한다.
- 리전은 `singapore`다. TiDB가 도쿄(`ap-northeast-1`)에 있고 Render에는 도쿄 리전이 없다.

이 결정은 [09](../architecture/09-operations.md#api-이미지)에 있던 "호스팅 전용 설정 파일은 두지 않는다"를 대체한다.

## 원칙

호스팅별 **배포 설정 파일**은 허용한다. 애플리케이션의 업무 로직과 실행 환경은 호스팅에 의존하지 않는다.

- 코드에 특정 호스팅의 API, 환경 변수, 절대경로에 따른 분기를 넣지 않는다. 설정은 일반 환경 변수로 받는다.
- 표준 Docker 이미지는 배포 설정 파일 없이도 빌드되고 실행돼야 한다.

## 결과

- 설정 변경이 PR에서 검토되고, 같은 설정으로 서비스를 다시 만들 수 있다.
- `render.yaml`을 바꾼 뒤에는 CI 통과를 확인하고 Manual sync를 직접 눌러야 한다.
- `main`의 검사 중 하나라도 실패하면(GitHub Pages 배포 포함) API도 배포되지 않는다.
- 다른 호스팅으로 옮길 때는 이 파일을 쓰지 않고 [09의 이전 절차](../architecture/09-operations.md#다른-docker-호스팅으로-이전)를 따른다.

## 대안

| 대안 | 채택하지 않은 이유 |
| --- | --- |
| Dashboard에서 수동 설정, 파일 없음 | 설정이 저장소에 남지 않아 검토·재현이 어렵다 |
| CI에서 deploy hook 호출 | hook URL(secret)을 GitHub에 보관해야 한다 |
| CI에서 이미지를 게시하고 Render가 가져옴 | 레지스트리와 인증정보 관리가 추가된다 |
