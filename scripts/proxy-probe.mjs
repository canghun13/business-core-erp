// 임시 진단(U9)의 확인 요청을 보낸다. 상태 코드만 출력한다. 진단과 함께 제거한다.
//   node scripts/proxy-probe.mjs <API 주소> <실행 ID> [A|B]
const [base, runId, net = 'A'] = process.argv.slice(2);
if (!base || !/^[A-Za-z0-9-]{8,64}$/.test(runId ?? '') || !['A', 'B'].includes(net)) {
  console.error('사용법: node scripts/proxy-probe.mjs <API 주소> <실행 ID> [A|B]');
  process.exit(1);
}

// proxy-diagnostics.ts의 MARKER, PROBE와 같다. 문서용 대역이다.
const marker = { 'x-forwarded-for': '203.0.113.7' };
const spoof = '198.51.100.9';
const cases = [
  ...Array(3).fill(['일반', {}]),
  ...Array(3).fill(['표시값', marker]),
  ['CF-Connecting-IP 위조', { ...marker, 'cf-connecting-ip': spoof }],
  ['True-Client-IP 위조', { ...marker, 'true-client-ip': spoof }],
  ['X-Real-IP 위조', { ...marker, 'x-real-ip': spoof }],
  ['Forwarded 위조', { ...marker, forwarded: `for=${spoof}` }],
];

const url = new URL('/api/v1/proxy-check', base);
url.searchParams.set('net', net);
url.searchParams.set('diag', runId);
for (const [label, headers] of cases) {
  const response = await fetch(url, { headers, redirect: 'manual' });
  await response.arrayBuffer();
  console.log(`${label}: ${response.status}`);
  // 제한에 걸리면 진단에 기록되지 않는다. 더 보내지 않는다.
  if (response.status === 429) {
    console.log(`Retry-After ${response.headers.get('retry-after')}초 뒤 다시 실행한다.`);
    process.exitCode = 1;
    break;
  }
}
