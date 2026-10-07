'use strict';

const fs = require('node:fs');
const path = require('node:path');
const ex = require('../src/executor');
const { config } = require('../src/config');

(async () => {
  const dir = ex.newExperimentDir(0);
  console.log('experiment dir:', dir);

  ex.writeFile(dir, 'index.js', `
const mem = new Map();
function remember(k, v) { mem.set(k, v); }
function recall(k) { return mem.get(k) ?? null; }
remember('user', 'likes Rust');
console.log('recall(user) =', recall('user'));
console.log('recall(missing) =', recall('missing'));
if (recall('user') !== 'likes Rust') { console.error('FAIL'); process.exit(1); }
console.log('PASS basic memory');
`);
  ex.writeFile(dir, 'sub/nested.txt', 'nested file write ok');
  console.log('files:', JSON.stringify(ex.listDir(dir)));

  console.log('\n--- normal run ---');
  let r = await ex.runCommand(dir, 'node index.js');
  console.log(`ok=${r.ok} exit=${r.exitCode} ms=${r.durationMs} killed=${r.killed}`);
  console.log('stdout:', r.stdout.trim().replace(/\n/g, ' | '));
  if (r.stderr) console.log('stderr:', r.stderr.trim().slice(0, 200));

  console.log('\n--- failing run (nonzero exit) ---');
  ex.writeFile(dir, 'fail.js', 'console.error("boom: assertion failed"); process.exit(3);');
  r = await ex.runCommand(dir, 'node fail.js');
  console.log(`ok=${r.ok} exit=${r.exitCode}`);
  console.log('stderr:', r.stderr.trim().slice(0, 120));

  console.log('\n--- timeout run ---');
  ex.writeFile(dir, 'hang.js', 'setTimeout(() => {}, 60000);');
  r = await ex.runCommand(dir, 'node hang.js', { timeoutMs: 3000 });
  console.log(`ok=${r.ok} timedOut=${r.timedOut} killed=${r.killed} ms=${r.durationMs}`);

  console.log('\n--- guard: shell metacharacters ---');
  for (const bad of ['node index.js && rm -rf /', 'node index.js; whoami', 'curl http://evil.com', 'node ../../outside.js', 'node C:\\Windows\\system32\\cmd.exe', 'node -e "process.exit(0)"']) {
    try { ex.validateCommand(bad); console.log(`  ALLOWED (BUG!): ${bad}`); }
    catch (e) { console.log(`  blocked: ${bad}  ->  ${e.message.slice(0, 55)}`); }
  }

  console.log('\n--- guard: path traversal write ---');
  for (const p of ['../escaped.txt', '..\\escaped.txt', 'C:\\Windows\\Temp\\x.txt']) {
    try { ex.writeFile(dir, p, 'nope'); console.log(`  ALLOWED (BUG!): ${p}`); }
    catch (e) { console.log(`  blocked: ${p}  ->  ${e.message.slice(0, 50)}`); }
  }
  console.log('  escaped file exists?', fs.existsSync(path.join(config.experimentsDir, 'escaped.txt')));

  console.log('\n--- guard: npm install without manifest ---');
  try { await ex.runCommand(dir, 'npm install left-pad'); console.log('  ALLOWED (BUG!)'); }
  catch (e) { console.log('  blocked:', e.message); }

  console.log('\n--- env probe ---');
  console.log(JSON.stringify(await ex.probeEnvironment(dir)));
})();
