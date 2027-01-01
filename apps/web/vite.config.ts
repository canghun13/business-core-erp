import { copyFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, loadEnv, type Plugin, type ResolvedConfig } from 'vite';
import { buildCsp } from './src/shared/csp.ts';

// GitHub Pages는 SPA 경로를 모르므로 index.html을 404.html로 복사한다.
function spaFallback(): Plugin {
  let config: ResolvedConfig;
  return {
    name: 'spa-fallback',
    apply: 'build',
    configResolved(resolved) {
      config = resolved;
    },
    async closeBundle() {
      const outDir = resolve(config.root, config.build.outDir);
      await copyFile(resolve(outDir, 'index.html'), resolve(outDir, '404.html'));
    },
  };
}

// 빌드 결과에만 CSP를 넣는다. 개발 서버는 인라인 스크립트와 WebSocket(HMR)을 써서 같은 정책을 쓸 수 없다.
function cspMeta(apiBaseUrl: string | undefined): Plugin {
  const charset = '<meta charset="UTF-8" />';
  return {
    name: 'csp-meta',
    apply: 'build',
    transformIndexHtml(html) {
      // 정책은 그보다 뒤에 있는 자원에만 적용되므로 문서의 앞에 둔다.
      if (!html.includes(charset)) throw new Error('CSP를 넣을 위치를 찾지 못했습니다.');
      const meta = `<meta http-equiv="Content-Security-Policy" content="${buildCsp(apiBaseUrl)}" />`;
      return html.replace(charset, `${charset}\n    ${meta}`);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, import.meta.dirname, 'VITE_');
  return {
    base: env.VITE_BASE_PATH || '/',
    plugins: [react(), cspMeta(env.VITE_API_BASE_URL), spaFallback()],
    server: { port: 5173, strictPort: true },
    preview: { port: 4173, strictPort: true },
  };
});
