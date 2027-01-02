// 터미널 입력. 비밀값은 화면에 쓰지 않고, 터미널이 아니면 받지 않는다(파이프·파일 입력 거부).
import { createInterface } from 'node:readline';

export class CliError extends Error {}

export interface Terminal {
  input: NodeJS.ReadStream;
  output: NodeJS.WriteStream;
}

const terminal: Terminal = { input: process.stdin, output: process.stderr };

function requireTerminal({ input }: Terminal): void {
  if (!input.isTTY) {
    throw new CliError(
      '터미널에서만 입력을 받습니다. PowerShell이나 CMD, Linux 터미널을 쓰세요(Git Bash의 mintty는 안 됩니다).',
    );
  }
}

export function ask(question: string, io: Terminal = terminal): Promise<string> {
  requireTerminal(io);
  const reader = createInterface({ input: io.input, output: io.output });
  return new Promise((resolve, reject) => {
    let answered = false;
    reader.on('close', () => {
      if (!answered) reject(new CliError('입력을 취소했습니다.'));
    });
    reader.question(question, (answer) => {
      answered = true;
      reader.close();
      resolve(answer);
    });
  });
}

export function askSecret(question: string, io: Terminal = terminal): Promise<string> {
  requireTerminal(io);
  const { input, output } = io;
  output.write(question);
  return new Promise((resolve, reject) => {
    const characters: string[] = [];
    const finish = (error?: Error) => {
      input.off('data', onData);
      input.setRawMode(false);
      input.pause();
      output.write('\n');
      if (error) reject(error);
      else resolve(characters.join(''));
    };
    const onData = (chunk: Buffer | string) => {
      // 붙여 넣으면 여러 글자가 한 번에 온다. 방향키 같은 제어 순서는 버린다.
      // eslint-disable-next-line no-control-regex
      const text = String(chunk).replace(/\u001b(\[[0-9;]*[~A-Za-z]|.)?/g, '');
      for (const character of text) {
        if (character === '\r' || character === '\n') return finish();
        if (character === '\u0003' || character === '\u0004') {
          return finish(new CliError('입력을 취소했습니다.'));
        }
        if (character === '\b' || character === '\u007f') characters.pop();
        else if (character >= ' ') characters.push(character);
      }
    };
    input.setRawMode(true);
    input.setEncoding('utf8');
    input.resume();
    input.on('data', onData);
  });
}
