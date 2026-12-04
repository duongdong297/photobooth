// Virtual gphoto + fake RAM mode: verify sync ordering and no camera deletion on I/O failure.
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
const root = path.resolve(import.meta.dirname, '..'), build = path.join(root, 'camera-helper/build'), gp = path.join(build, 'gphoto')
if (process.platform !== 'darwin') { console.log('gphoto sync test requires macOS'); process.exit(0) }
const tmp = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'gphoto-sync-'))), card = path.join(tmp, 'card'), dylib = path.join(tmp, 'fixture.dylib'), fixture = await fs.readFile(path.join(root, 'test/portrait.jpg'))
try {
  await fs.mkdir(card); await fs.writeFile(path.join(card, 'one.jpg'), fixture)
  execFileSync('clang', ['-dynamiclib', '-I', path.join(gp, 'include'), path.join(root, 'test-fixtures/gphoto-sync.c'), '-L', path.join(gp, 'lib'), '-lgphoto2', `-Wl,-rpath,${path.join(gp, 'lib')}`, '-o', dylib])
  for (const mode of ['success', 'filefail', 'dirfail']) {
    const work = path.join(tmp, mode); await fs.mkdir(work)
    const p = spawn(process.env.BOOTH_GPHOTO_HELPER || path.join(build, 'mac/bin/camera-helper'), ['--dir', work], { env: { ...process.env, BOOTH_SYNC_FIXTURE: mode, BOOTH_SYNC_WORK: work, DYLD_INSERT_LIBRARIES: dylib, IOLIBS: path.join(gp, 'test-iolibs'), VCAMERADIR: card }, stdio: ['pipe', 'pipe', 'pipe'] })
    let buf = Buffer.alloc(0), stderr = '', seq = 0, pending = new Map()
    p.stderr.on('data', d => { stderr += d })
    p.stdout.on('data', d => { buf = Buffer.concat([buf, d]); while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(0)) { const n = buf.readUInt32BE(0), kind = buf[4], body = buf.subarray(5, 5 + n); buf = buf.subarray(5 + n); if (kind === 0) { const m = JSON.parse(body); pending.get(m.id)?.(m); pending.delete(m.id) } } })
    const call = op => new Promise((resolve, reject) => { const id = ++seq, t = setTimeout(() => reject(Error(`timeout ${mode} ${op}`)), 15000); pending.set(id, m => { clearTimeout(t); resolve(m) }); p.stdin.write(`${id} ${op}\n`) })
    try {
      assert.ok((await call('list')).cameras.some(c => c.id === 'gphoto:Nikon DSC D750'))
      assert.equal((await call('open gphoto:Nikon DSC D750')).ok, true)
      const result = await call('shoot'); await call('close'); const exit = once(p, 'exit'); p.stdin.end(); await exit
      assert.deepEqual(await fs.readFile(path.join(work, 'gphoto-1.jpg')), fixture, 'local JPEG survives')
      assert.equal((stderr.match(/FIXTURE_CAPTURE\n/g) || []).length, 1, 'capture is never retried')
      assert.match(stderr, /FIXTURE_FILE_SYNC/)
      if (mode === 'success') {
        assert.equal(result.ok, true); assert.match(stderr, /FIXTURE_FILE_SYNC[\s\S]*FIXTURE_DIR_SYNC[\s\S]*FIXTURE_CAMERA_DELETE/)
      } else {
        assert.equal(result.error, 'capture_uncertain'); assert.match(result.message, /sync failed/); assert.doesNotMatch(stderr, /FIXTURE_CAMERA_DELETE/)
        if (mode === 'dirfail') assert.match(stderr, /FIXTURE_FILE_SYNC[\s\S]*FIXTURE_DIR_SYNC/)
        else assert.doesNotMatch(stderr, /FIXTURE_DIR_SYNC/)
      }
      console.log(mode, 'ok')
    } finally { p.stdin.end(); if (p.exitCode === null) p.kill('SIGTERM') }
  }
} finally { await fs.rm(tmp, { recursive: true, force: true }) }
