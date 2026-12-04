// Diagnostic command uses the real helper + virtual gphoto; no real camera or shutter.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), build = path.join(root, 'camera-helper/build'), gp = path.join(build, 'gphoto')
if (process.platform !== 'darwin') { console.log('gphoto diagnostic test requires macOS'); process.exit(0) }
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gphoto-diagnostic-')), card = path.join(tmp, 'card'), dylib = path.join(tmp, 'fixture.dylib')
try {
  await fs.mkdir(card); await fs.copyFile(path.join(root, 'test/portrait.jpg'), path.join(card, 'one.jpg'))
  execFileSync('clang', ['-dynamiclib', '-I', path.join(gp, 'include'), path.join(root, 'test-fixtures/gphoto-preflight.c'), '-L', path.join(gp, 'lib'), '-lgphoto2', `-Wl,-rpath,${path.join(gp, 'lib')}`, '-o', dylib])
  for (const mode of ['disabled', 'quiet', 'unknown', 'file', 'fetchfail', 'iofail']) {
    const work = path.join(tmp, mode); if (mode === 'iofail') await fs.writeFile(work, 'not a directory'); else await fs.mkdir(work)
    const env = { ...process.env, BOOTH_EVENT_FIXTURE: mode === 'disabled' ? 'quiet' : mode, DYLD_INSERT_LIBRARIES: dylib, IOLIBS: path.join(gp, 'test-iolibs'), VCAMERADIR: card }
    if (mode === 'disabled') delete env.BOOTH_GPHOTO_DIAGNOSTIC; else env.BOOTH_GPHOTO_DIAGNOSTIC = '1'
    const p = spawn(path.join(build, 'mac/bin/camera-helper'), ['--dir', work], { env, stdio: ['pipe', 'pipe', 'pipe'] })
    let buf = Buffer.alloc(0), stderr = '', seq = 0, pending = new Map()
    p.stderr.on('data', d => { stderr += d })
    p.stdout.on('data', d => { buf = Buffer.concat([buf, d]); while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(0)) { const n = buf.readUInt32BE(0), kind = buf[4], body = buf.subarray(5, 5 + n); buf = buf.subarray(5 + n); if (kind === 0) { const m = JSON.parse(body); pending.get(m.id)?.(m); pending.delete(m.id) } } })
    const call = op => new Promise((resolve, reject) => { const id = ++seq, t = setTimeout(() => reject(Error(`timeout ${mode} ${op}`)), 15000); pending.set(id, m => { clearTimeout(t); resolve(m) }); p.stdin.write(`${id} ${op}\n`) })
    try {
      assert.ok((await call('list')).cameras.some(c => c.id === 'gphoto:Nikon DSC D750'))
      assert.equal((await call('open gphoto:Nikon DSC D750')).ok, true)
      const result = await call('events')
      if (mode === 'quiet') assert.equal((await call('shoot')).error, 'bad_op', 'diagnostic mode forbids shutter')
      await call('close'); const exit = once(p, 'exit'); p.stdin.end(); await exit
      assert.doesNotMatch(stderr, /FIXTURE_CAPTURE_CALLED/, 'diagnostic cannot trigger capture')
      if (mode === 'quiet') assert.equal(result.ok, true)
      else if (mode === 'disabled') { assert.equal(result.error, 'bad_op'); assert.doesNotMatch(stderr, /FIXTURE_EVENT_READ/) }
      else { assert.equal(result.error, mode === 'iofail' ? 'pre_shutter_safe' : 'capture_uncertain'); if (mode === 'iofail') assert.doesNotMatch(stderr, /FIXTURE_EVENT_READ/) }
      if (mode === 'file' || mode === 'fetchfail') {
        const names = await fs.readdir(work), evidence = names.find(n => n.startsWith('unassigned-event-') && !n.endsWith('.data'))
        assert.ok(evidence, 'event evidence survives diagnostic exit')
        if (mode === 'file') assert.equal(await fs.readFile(path.join(work, `${evidence}.data`), 'utf8'), 'fixture-stale-bytes')
        else assert.match(result.message, /could not be fully saved/)
      }
      console.log(mode, 'ok')
    } finally { p.stdin.end(); if (p.exitCode === null) p.kill('SIGTERM') }
  }
} finally { await fs.rm(tmp, { recursive: true, force: true }) }
