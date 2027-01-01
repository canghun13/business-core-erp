# ADR-0010. 단일 업무 DB 계정

- 상태: 승인
- 일자: 2027-01-01
- 대체: [ADR-0007](0007-credential-management-sops-age.md)의 DB 계정 분리와 임시 `DROP` 결정, [ADR-0006](0006-free-hosting-and-environments.md)의 런타임·마이그레이션 계정 구분. SOPS+age 결정과 나머지는 유지한다.

## 배경

계정을 `erp_dev`, `erp_app`, `erp_migrate`로 나눴지만 비밀번호를 저장한 것은 `erp_dev`뿐이었다([기록](../architecture/10-verification-plan.md#2027-01-01-db-계정-통합-전환)). 사용할 수 있는 인증정보는 `dev.env`의 `erp_dev`와 root였고, 공개 API는 root로 접속하고 있었다. 혼자 운영하는 프로젝트에서 계정 세 개의 비밀번호를 따로 보관·전달하는 절차는 유지하기 어려웠다.

## 결정

- TiDB 인스턴스 1개와 `test` DB 1개를 그대로 쓴다.
- DB 계정은 **업무 계정 `erp_dev`와 관리자 root** 두 가지만 쓴다.
- 집·회사의 개발 실행, DB 통합 테스트, Render가 같은 `erp_dev`를 쓴다. 비밀번호를 새로 발급하지 않고 `erp-secrets`의 `dev.env`를 원본으로 한다.
- `erp_dev`는 DML(`SELECT`, `INSERT`, `UPDATE`, `DELETE`) 전용이다. DDL 권한을 주지 않는다.
- root는 관리자 작업과 **수동 마이그레이션**에만 쓴다. root 인증정보를 `.env`, `erp-secrets`, Render, GitHub에 저장하지 않는다.
- 마이그레이션은 개발 PC에서 사람이 실행한다. CI·배포 단계의 자동 적용은 하지 않는다.

## 결과

- 런타임이 스키마를 바꿀 수 없는 것은 유지된다.
- Render와 개발 PC가 같은 비밀번호를 쓴다. 한쪽에서 유출되면 둘 다 바꿔야 하고, 계정으로 접속 주체를 구분할 수 없다.
- 개발 PC의 코드가 가진 DML 권한은 이전과 같다. 같은 DB를 쓰므로 데이터 분리는 계속 테넌트 격리에 의존한다.
- 마이그레이션은 전체 권한을 가진 계정으로 실행한다. 임시 `DROP` 부여·회수 같은 권한 장벽이 없으므로 승인, 백업, SQL 검토가 유일한 보호 수단이다([09](../architecture/09-operations.md#수동-마이그레이션)).
- `erp_app`과 `erp_migrate`는 DB에 남지만 쓰지 않는다. 삭제나 잠금은 별도 승인 사항이다.

## 대안

| 대안 | 채택하지 않은 이유 |
| --- | --- |
| `erp_app`·`erp_migrate` 비밀번호를 재발급해 분리 유지 | 신규 인증정보를 발급하지 않기로 했고 보관 대상이 늘어난다 |
| `erp_dev`에 DDL 권한 추가 | 공개 런타임이 스키마를 바꿀 수 있게 된다 |
| 모든 곳에서 root 사용 | 앱 코드의 결함이나 유출이 DB 전체와 계정 관리에 미친다 |
