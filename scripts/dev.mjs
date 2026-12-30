// api와 web 개발 서버를 함께 실행한다. 셸 전용 문법을 피하기 위한 스크립트.
import { spawn } from 'node:child_process';

const children = ['@erp/api', '@erp/web'].map((workspace) =>
  spawn(`npm run dev --workspace=${workspace}`, { stdio: 'inherit', shell: true }),
);

for (const child of children) {
  child.on('exit', (code) => {
    process.exitCode ||= code ?? 0;
    for (const other of children) if (other !== child) other.kill();
  });
}
