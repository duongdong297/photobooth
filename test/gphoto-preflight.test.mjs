// Exercises the actual helper with virtual gphoto and injected events; never accesses physical USB.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), build = path.join(root, 'camera-helper/build'), gp = path.join(build, 'gphoto')
if (process.platform !== 'darwin') { console.log('gphoto preflight test requires macOS'); process.exit(0) }
const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'gphoto-preflight-')), card = path.join(tmp, 'card'), dylib = path.join(tmp, 'fixture.dylib')
try {
  await fs.mkdir(card); await fs.copyFile(path.join(root, 'test/portrait.jpg'), path.join(card, 'one.jpg'))
  execFileSync('clang', ['-dynamiclib', '-I', path.join(gp, 'include'), path.join(root, 'test-fixtures/gphoto-preflight.c'), '-L', path.join(gp, 'lib'), '-lgphoto2', `-Wl,-rpath,${path.join(gp, 'lib')}`, '-o', dylib])
  for (const mode of ['quiet', 'battery', 'battery-file', 'battery-storm', 'untrusted', 'unknown', 'complete', 'slow', 'file', 'fetchfail', 'iofail']) {
    const work = path.join(tmp, mode)
    if (mode === 'iofail') await fs.writeFile(work, 'not a directory'); else await fs.mkdir(work)
    const p = spawn(process.env.BOOTH_GPHOTO_HELPER || path.join(build, 'mac/bin/camera-helper'), ['--dir', work], { env: { ...process.env, BOOTH_EVENT_FIXTURE: mode, DYLD_INSERT_LIBRARIES: dylib, IOLIBS: path.join(gp, 'test-iolibs'), VCAMERADIR: card }, stdio: ['pipe', 'pipe', 'pipe'] })
    let buf = Buffer.alloc(0), stderr = '', seq = 0, pending = new Map()
    p.stderr.on('data', d => { stderr += d })
    p.stdout.on('data', d => { buf = Buffer.concat([buf, d]); while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(0)) { const n = buf.readUInt32BE(0), kind = buf[4], body = buf.subarray(5, 5 + n); buf = buf.subarray(5 + n); if (kind === 0) { const m = JSON.parse(body); pending.get(m.id)?.(m); pending.delete(m.id) } } })
    const call = op => new Promise((resolve, reject) => { const id = ++seq, t = setTimeout(() => reject(Error(`timeout ${mode} ${op}`)), 15000); pending.set(id, m => { clearTimeout(t); resolve(m) }); p.stdin.write(`${id} ${op}\n`) })
    try {
      assert.ok((await call('list')).cameras.some(c => c.id === 'gphoto:Nikon DSC D750'))
      assert.equal((await call('open gphoto:Nikon DSC D750')).ok, true)
      const result = await call('shoot'); await call('close'); const exit = once(p, 'exit'); p.stdin.end(); await exit
      if (mode !== 'iofail') assert.match(stderr, /camera preflight:/)
      if (mode === 'quiet' || mode === 'battery') { assert.match(stderr, /FIXTURE_CAPTURE_CALLED/); assert.equal(result.error, 'shot_failed') }
      else {
        assert.doesNotMatch(stderr, /FIXTURE_CAPTURE_CALLED/); assert.equal(result.error, mode === 'iofail' ? 'pre_shutter_safe' : 'pre_shutter_unresolved')
        if (mode === 'file' || mode === 'battery-file' || mode === 'fetchfail') {
          const names = await fs.readdir(work), evidence = names.find(n => n.startsWith('unassigned-event-') && !n.endsWith('.data'))
          assert.ok(evidence, 'unassigned ownership evidence retained')
          assert.match(await fs.readFile(path.join(work, evidence), 'utf8'), /Unassigned camera file event/)
          if (mode !== 'fetchfail') assert.equal(await fs.readFile(path.join(work, `${evidence}.data`), 'utf8'), 'fixture-stale-bytes')
          else { assert.match(result.message, /could not be fully saved/); assert.ok(!names.some(n => n.endsWith('.data'))) }
        }
        if (mode === 'iofail') { assert.match(result.message, /not writable/); assert.doesNotMatch(stderr, /FIXTURE_EVENT_READ/) }
      }
      console.log(mode, 'ok', result.error)
    } finally { p.stdin.end(); if (p.exitCode === null) p.kill('SIGTERM') }
  }
} finally { await fs.rm(tmp, { recursive: true, force: true }) }
