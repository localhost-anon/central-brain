import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

describe('static UI', () => {
  it('ships index.html, styles.css and a syntactically valid app.js wired to the API', () => {
    const html = fs.readFileSync('web/index.html', 'utf8');
    expect(html).toContain('<title>Central Brain</title>');
    expect(html).toContain('app.js');
    expect(fs.existsSync('web/styles.css')).toBe(true);
    execFileSync(process.execPath, ['--check', 'web/app.js']);
    const js = fs.readFileSync('web/app.js', 'utf8');
    for (const route of ['/api/goals', '/api/needs-you', '/api/events', '/api/projects', '/api/questions/', '/api/approvals/', '/api/memory']) {
      expect(js).toContain(route);
    }
    expect(js).toContain('function esc(');
    expect(js).toContain("import { renderMarkdown } from './markdown.js'");
    execFileSync(process.execPath, ['--check', 'web/markdown.js']);
    expect(js).toContain('function hasDraft(');
    expect(js).toContain('workerError');
    expect(html.includes('id="stale"') || js.includes('id="stale"')).toBe(true);
  });

  it('brain ui is registered', () => {
    const help = execFileSync('npx', ['tsx', 'src/cli/index.ts', 'ui', '--help'], { encoding: 'utf8' });
    expect(help).toContain('--port');
    expect(help).toContain('--no-open');
  });
});
