// Markdown의 저장소 내부 링크(파일과 제목 앵커)를 확인한다. 의존성과 네트워크를 쓰지 않는다.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';

const files = execFileSync(
  'git',
  ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', '*.md'],
  { encoding: 'utf8' },
)
  .split('\0')
  .filter((file) => file && existsSync(file));

// 코드 블록 안의 제목과 링크는 검사하지 않는다.
const read = (file) => readFileSync(file, 'utf8').replace(/^(```|~~~)[\s\S]*?^\1/gm, '');

function anchors(file) {
  const found = new Set();
  for (const [, title] of read(file).matchAll(/^#{1,6}\s+(.+?)\s*$/gm)) {
    const slug = title
      .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}_\- ]/gu, '')
      .replace(/ /g, '-');
    let unique = slug;
    for (let i = 1; found.has(unique); i += 1) unique = `${slug}-${i}`;
    found.add(unique);
  }
  return found;
}

const broken = [];
let checked = 0;
for (const file of files) {
  const text = read(file).replace(/`[^`\n]*`/g, '');
  for (const [, link] of text.matchAll(/\]\(\s*<?([^)\s>]+)[^)]*\)/g)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(link)) continue;
    checked += 1;
    const [path, anchor] = link.split('#').map(decodeURIComponent);
    const target = path ? join(dirname(file), path) : file;
    if (!existsSync(target)) broken.push(`${file}: ${link} (파일 없음)`);
    else if (anchor && target.endsWith('.md') && statSync(target).isFile()) {
      if (!anchors(target).has(anchor)) broken.push(`${file}: ${link} (제목 없음)`);
    }
  }
}

console.log(`문서 ${files.length}개, 내부 링크 ${checked}개, 깨진 링크 ${broken.length}개`);
if (broken.length > 0) {
  console.error(broken.join('\n'));
  process.exit(1);
}
