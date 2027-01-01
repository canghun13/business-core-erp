# ADR-0012. root 마이그레이션의 로컬 인증 중계

- 상태: **채택(2027-01-01).** Linux CI와 Windows 실제 콘솔 확인 뒤 실제 DB 주소 차단을 풀었다([검토 기록](../architecture/10-verification-plan.md#2027-01-01-linux-확인-최종-검토와-차단-해제u25)). 실제 DB에서는 아직 실행하지 않았다.
- 일자: 2027-01-01
- 해결 대상: [U25](../architecture/10-verification-plan.md#2-2-미해결-사항)

## 배경

Prisma 7.10.1의 CLI는 접속 문자열을 `--datasource` 명령 인자로 schema engine에 넘긴다. root 비밀번호를 명령행 인자에 남기지 않는다는 규칙([09](../architecture/09-operations.md#수동-마이그레이션))을 지키면 `migrate deploy`를 실행할 수 없다. 공식 수정은 아직 없다([prisma/orm #30763](https://github.com/prisma/orm/issues/30763)).

## 결정

[migrate.mjs](../../scripts/migrate.mjs)가 Prisma CLI를 띄우되, 접속 문자열에는 `127.0.0.1`의 중계 주소와 **실행마다 새로 만드는 일회용 비밀번호**만 넣는다.

- root 비밀번호는 터미널에서 숨겨 입력받아 실행기의 메모리에만 둔다. 파일, 환경 변수, 명령 인자로 받거나 넘기지 않는다.
- 중계는 일회용 비밀번호를 확인한 뒤, 인증서와 호스트 이름을 검증한 TLS로 DB에 접속해 `mysql_native_password` 인증만 바꿔 준다. 이후는 바이트를 그대로 옮긴다.
- 주소, DB 이름, 계정 접두어는 `sops exec-env`로 주입한 `erp_dev`의 접속 값에서 얻는다.
- 허용 명령은 `migrate status`, `migrate deploy`, `migrate resolve`, `db execute --file`뿐이다.
- 한 실행에 인증하는 연결은 schema engine이 실제로 쓰는 수까지다. `migrate` 명령은 2개(순차), `db execute`는 1개다. 넘는 접속은 거부하고 실행을 실패로 알린다.
- root 인증값을 DB에 보내기 전에, 접속한 소켓의 소유 프로세스가 실행기가 띄운 Prisma CLI의 자손인지 OS에 확인한다([migrate.peer.mjs](../../scripts/migrate.peer.mjs): Linux는 `/proc`, Windows는 `Get-NetTCPConnection`). 확인할 수 없으면 거부한다.
- 접속 문자열에 `prefer_socket=false`를 넣는다. 없으면 Windows가 아닌 engine은 접속 후 `@@socket`의 로컬 Unix 소켓으로 다시 접속해 중계를 벗어난다.
- 인증하지 않은 접속은 동시에 8개, 30초까지만 둔다.
- engine에 넘기는 환경에서 접속값과 `PRISMA_*`, `NODE_OPTIONS`를 뺀다.

Node 표준 모듈만 쓰며 새 의존성·서비스·비용이 없다. SQL을 해석하거나 이력을 직접 쓰지 않으므로 자체 마이그레이션 적용기가 아니다.

## 결과

- `migrate deploy`만 쓰는 규칙, root 미저장, root 미노출 규칙을 바꾸지 않는다.
- MySQL 접속 핸드셰이크를 직접 다루는 코드가 생긴다. Prisma나 DB의 인증 방식이 바뀌면 실패하며, 시험([migrate.test.mjs](../../scripts/migrate.test.mjs))으로 확인한다.
- schema engine과 중계 사이는 루프백 평문이다. 그 구간을 보려면 관리자 권한이 필요하다.
- 실행 중에는 일회용 비밀번호가 명령 인자에 보인다. 그러나 Prisma의 자손이 아닌 프로세스의 접속은 비밀번호가 맞아도 거부하므로, 값을 읽는 것만으로는 root 세션을 얻지 못한다. engine에 코드를 주입하거나 실행기의 파일·메모리를 바꿀 수 있는 같은 사용자·관리자는 막지 못한다. Prisma CLI가 그런 권한으로 바꿔치기된 경우도 같다.
- 주소는 `dev.env`에서 온다. 이 파일을 바꿀 수 있는 사람이 자기 서버(유효한 인증서)를 가리키게 하면, 입력한 root 비밀번호의 인증값을 실시간으로 실제 DB에 넘길 수 있다. `erp-secrets`의 쓰기 권한이 곧 신뢰 경계다.
- 접속마다 프로세스를 확인한다. Windows에서는 PowerShell 실행에 연결당 약 2초가 더 걸린다. Linux와 Windows가 아닌 OS에서는 실행할 수 없다.
- 연결 수는 Prisma 7.10.1에서 잰 값이다. Prisma를 바꾸면 시험이 먼저 확인한다. engine이 더 적게 쓰게 바뀌면 남는 자리가 생기므로 시험은 같은 수인지 본다.
- 같은 사용자의 악성 프로세스가 실행기의 메모리나 키 입력을 읽는 것은 막지 못한다.
- Prisma가 수정되면 중계를 없애고 이 ADR을 대체한다.

## 비교

| 기준 | 인증 중계(채택) | root 비밀번호 재설정 | SQL 편집기 + `migrate resolve` |
| --- | --- | --- | --- |
| root 노출 | 명령 인자·파일·기록에 없음 | **명령 인자에 노출**, 재설정으로 사후 무효화 | 개발 PC에 root가 없음. `resolve`의 `erp_dev`는 명령 인자에 노출 |
| 기존 규칙 | 지킴(새 구성 요소라 이 ADR 필요) | "명령행 인자에 남기지 않는다"를 바꿔야 함 | "`migrate deploy`만 사용"을 바꿔야 함 |
| 이력·체크섬 | Prisma가 적용과 함께 기록 | Prisma가 적용과 함께 기록 | 적용과 기록이 분리됨. 붙여 넣은 SQL이 파일과 같은지 보장하지 않음 |
| 실패 복구 | Prisma의 실패 기록과 `resolve` | 같음 | 실패 기록이 남지 않아 어디까지 적용됐는지 사람이 확인 |
| 환경 | Node만. CMD·PowerShell·Linux | 같음, 콘솔 접속 필요 | 브라우저. 편집기의 계정·DDL 지원은 **미확인** |
| 운영 | 비밀번호 한 번 입력 | 매번 재설정하고, 잊으면 노출이 남음 | 문장 복사와 `resolve`를 사람이 맞춤 |
