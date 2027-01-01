// 중계에 접속한 쪽이 실행기가 띄운 Prisma 프로세스(와 그 자손)인지 OS에 확인한다.
// 일회용 비밀번호는 명령 인자에 보이므로 비밀번호만으로는 engine인지 알 수 없다.
import { execFile } from 'node:child_process';
import { readdir, readFile, readlink } from 'node:fs/promises';
import path from 'node:path';

/**
 * processes는 [pid, 부모 pid, 생성 시각] 목록. root 자신과 모든 자손을 돌려준다.
 * Windows는 부모가 죽어도 부모 pid를 남겨 두므로, 재사용된 pid의 옛 자식은 생성 시각으로 거른다.
 * Linux는 남은 자식의 부모를 바꾸므로 생성 시각을 주지 않는다.
 */
export function familyOf(root, processes) {
  const created = new Map(processes.map(([pid, , time]) => [pid, time]));
  const family = new Set([root]);
  for (let size = 0; size !== family.size;) {
    size = family.size;
    for (const [pid, parent, time] of processes) {
      if (family.has(parent) && !(time < created.get(parent))) family.add(pid);
    }
  }
  return family;
}

/** /proc/net/tcp에서 peerPort → relayPort(둘 다 127.0.0.1) 소켓의 inode를 찾는다. */
export function socketInode(table, peerPort, relayPort) {
  const end = (port) => `0100007F:${port.toString(16).toUpperCase().padStart(4, '0')}`;
  const row = table
    .split('\n')
    .map((line) => line.trim().split(/\s+/))
    .find((field) => field[1] === end(peerPort) && field[2] === end(relayPort));
  return row?.[9];
}

async function onLinux(root, peerPort, relayPort) {
  const inode = socketInode(await readFile('/proc/net/tcp', 'utf8'), peerPort, relayPort);
  if (!inode) return false;
  const pids = (await readdir('/proc')).filter((name) => /^\d+$/.test(name));
  const parents = await Promise.all(
    pids.map(async (pid) => {
      // stat의 두 번째 항목(이름)에는 공백과 괄호가 들어갈 수 있다.
      const stat = await readFile(`/proc/${pid}/stat`, 'utf8').catch(() => '');
      return [Number(pid), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1])];
    }),
  );
  for (const pid of familyOf(root, parents)) {
    const files = await readdir(`/proc/${pid}/fd`).catch(() => []);
    for (const file of files) {
      const target = await readlink(`/proc/${pid}/fd/${file}`).catch(() => '');
      if (target === `socket:[${inode}]`) return true;
    }
  }
  return false;
}

async function onWindows(root, peerPort, relayPort) {
  const shell = path.join(
    process.env.SystemRoot ?? 'C:\\Windows',
    'System32/WindowsPowerShell/v1.0/powershell.exe',
  );
  // 두 포트는 숫자라 명령에 그대로 넣는다.
  const script = `(Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort ${Number(peerPort)} -RemotePort ${Number(relayPort)} -ErrorAction Stop).OwningProcess
Get-CimInstance Win32_Process | ForEach-Object { "$($_.ProcessId) $($_.ParentProcessId) $($_.CreationDate.Ticks)" }`;
  // PowerShell 7에서 물려받은 모듈 경로는 Windows PowerShell의 모듈 로딩을 깨뜨릴 수 있다.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) => name.toLowerCase() !== 'psmodulepath'),
  );
  const output = await new Promise((resolve, reject) => {
    execFile(
      shell,
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { timeout: 20_000, windowsHide: true, env, maxBuffer: 8 * 1024 * 1024 },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
  });
  const [owner, ...rows] = output.trim().split(/\r?\n/);
  return familyOf(
    root,
    rows.map((row) => row.split(' ').map(Number)),
  ).has(Number(owner));
}

/** 확인할 수 없으면 거짓이다. */
export async function ownedBy(root, peerPort, relayPort) {
  const check = { linux: onLinux, win32: onWindows }[process.platform];
  if (!root || !check) return false;
  return check(root, peerPort, relayPort).catch(() => false);
}
