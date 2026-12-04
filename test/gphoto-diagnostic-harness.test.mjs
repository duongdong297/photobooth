import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'diag-harness-'))
try {
  for (const mode of ['quiet', 'file']) {
    const work = path.join(tmp, mode), log = path.join(tmp, `${mode}.log`); await fs.mkdir(work)
    const p = spawn(process.execPath, [path.join(root, 'scripts/gphoto-events-diagnostic.mjs'), path.join(root, 'test-fixtures/gphoto-diagnostic-fake.mjs'), work], { env: { ...process.env, BOOTH_TEST_DIAG_MODE: mode, BOOTH_TEST_DIAG_LOG: log }, stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''; p.stdout.on('data', d => { output += d }); p.stderr.on('data', d => { output += d })
    if (mode === 'quiet') { const [code] = await once(p, 'exit'); assert.equal(code, 0); assert.deepEqual((await fs.readFile(log, 'utf8')).trim().split('\n'), ['list', 'open', 'events', 'close']) }
    else {
      for (let i = 0; i < 100 && !output.includes('HOLD:'); i++) await new Promise(r => setTimeout(r, 50))
      assert.match(output, /HOLD:/); assert.equal(p.exitCode, null); assert.equal(await fs.readFile(path.join(work, 'evidence'), 'utf8'), 'fixture')
      assert.deepEqual((await fs.readFile(log, 'utf8')).trim().split('\n'), ['list', 'open', 'events'])
      const exit = once(p, 'exit'); p.kill('SIGKILL'); await exit // fake process only
    }
    console.log(mode, 'ok')
  }
} finally { await fs.rm(tmp, { recursive: true, force: true }) }
