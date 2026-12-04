import { execFileSync, spawnSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'eos-trace-')), exe = path.join(tmp, 'trace')
try {
  execFileSync('clang', [path.join(root, 'test-fixtures/gphoto-eos-trace.c'), '-o', exe])
  const env = { ...process.env }; delete env.BOOTH_GPHOTO_EVENT_TRACE
  const off = spawnSync(exe, [], { env, encoding: 'utf8' }); assert.equal(off.status, 0); assert.equal(off.stderr, '')
  const on = spawnSync(exe, [], { env: { ...env, BOOTH_GPHOTO_EVENT_TRACE: '1' }, encoding: 'utf8' }); assert.equal(on.status, 0)
  const lines = on.stderr.trim().split('\n'); assert.equal(lines.length, 64)
  assert.equal(lines[0], 'camera eos event: code=0xc189')
  assert.equal(lines[1], 'camera eos event: code=0xc189 property=0xd111')
  for (const line of lines) assert.match(line, /^camera eos event: code=0x[0-9a-f]+(?: property=0x[0-9a-f]+)?$/)
  console.log('EOS trace: opt-in, code/property only, capped at 64')
} finally { await fs.rm(tmp, { recursive: true, force: true }) }
