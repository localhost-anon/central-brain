// Stands in for `claude -p`: records its arguments and prompt, then prints FAKE_AUDIT_ANSWER.
import fs from 'node:fs';
let prompt = '';
for await (const c of process.stdin) prompt += c;
fs.writeFileSync(process.env.FAKE_AUDIT_LOG, JSON.stringify({ args: process.argv.slice(2), prompt }));
if (process.env.FAKE_AUDIT_FAIL) { console.log(JSON.stringify({ is_error: true, result: 'usage limit reached' })); process.exit(1); }
console.log(JSON.stringify({ is_error: false, total_cost_usd: 0.5, structured_output: JSON.parse(process.env.FAKE_AUDIT_ANSWER) }));
