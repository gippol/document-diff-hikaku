import { createHash } from 'node:crypto';
import { defineConfig, type Plugin } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { viteSingleFile } from 'vite-plugin-singlefile';

function singleFileCspPlugin(): Plugin {
  return {
    name: 'singlefile-strict-csp',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_options, bundle) {
        for (const asset of Object.values(bundle)) {
          if (asset.type !== 'asset' || !asset.fileName.endsWith('.html')) continue;
          const html = typeof asset.source === 'string' ? asset.source : asset.source.toString();
          const scriptHashes: string[] = [];
          for (const match of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)) {
            const content = match[1];
            if (content.length > 0) {
              const hash = createHash('sha256').update(content, 'utf8').digest('base64');
              scriptHashes.push(`'sha256-${hash}'`);
            }
          }
          const scriptSrc = scriptHashes.length > 0 ? scriptHashes.join(' ') : "'none'";
          const csp = [
            "default-src 'none'",
            `script-src ${scriptSrc}`,
            "style-src 'unsafe-inline'",
            "img-src 'self' data:",
            "connect-src 'none'",
            "font-src 'none'",
            "object-src 'none'",
            "media-src 'none'",
            "child-src 'none'",
            "base-uri 'none'",
            "form-action 'none'",
          ].join('; ');
          const metaTag = `<meta http-equiv="Content-Security-Policy" content="${csp}" />`;
          asset.source = html.replace(/<head>/i, `<head>\n    ${metaTag}`);
        }
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), viteSingleFile(), singleFileCspPlugin()],
  test: {
    environment: 'jsdom',
    globals: true,
  },
});
