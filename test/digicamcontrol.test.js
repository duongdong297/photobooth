const assert = require('node:assert/strict')
const http = require('node:http')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const Module = require('node:module')
const { EventEmitter } = require('node:events')
const child = require('node:child_process')
const tmp = path.join(os.tmpdir(), `dcc-test-${process.pid}`)
const jpeg = n => Buffer.from([255, 216, n, 255, 217])
let folder, shots = 0, frames = 0, hanging = false, noFile = false, failLive = true, failSet = false
const dirs = []
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1'), slc = u.searchParams.get('slc')
  if (u.pathname === '/session.json') return res.end('{}')
  if (u.pathname === '/liveview.jpg') return res.end(jpeg(0))
  if (u.searchParams.get('CMD') === 'LiveViewWnd_Show' && failLive) { res.statusCode = 503; return res.end('unavailable') }
  if (slc === 'set' && failSet) { res.statusCode = 503; return res.end('unavailable') }
  if (slc === 'set') { folder = u.searchParams.get('param2'); dirs.push(folder); return res.end('OK') }
  if (slc === 'capture') {
    shots++
    if (hanging) return // the camera may have fired despite a lost reply
    if (!noFile) await fs.writeFile(path.join(folder, 'shot.jpg'), jpeg(shots))
    return res.end('OK')
  }
  if (slc === 'get') return res.end('shot.jpg')
  res.end('OK')
})
async function run() {
  await fs.mkdir(tmp, { recursive: true })
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(5513, '127.0.0.1', resolve) })
  const originalLoad = Module._load, originalSpawn = child.spawn, originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')
  const app = { isPackaged: false, getPath: () => path.join(tmp, 'profile'), on: () => {} }
  child.spawn = () => {
    const p = new EventEmitter(); p.stdout = new EventEmitter(); p.stdin = new EventEmitter(); p.stdin.end = () => {}; p.kill = () => {}
    p.stdin.write = line => { const [n] = line.split(' '), b = Buffer.from(JSON.stringify({ id: Number(n), ok: true, cameras: [] })), h = Buffer.alloc(5); h.writeUInt32BE(b.length); setImmediate(() => p.stdout.emit('data', Buffer.concat([h, b]))); return true }
    return p
  }
  Module._load = function (name, parent, isMain) { return name === 'electron' ? { app, nativeImage: {} } : originalLoad.call(this, name, parent, isMain) }
  Object.defineProperty(process, 'platform', { value: 'win32' })
  try {
    const Cameras = require('../cameras'), output = path.join(tmp, 'output')
    assert.ok((await Cameras.list()).some(x => x.id === 'tether:digicamcontrol'))
    await assert.rejects(Cameras.open('tether:digicamcontrol', () => {}, () => {}), /503/)
    await assert.rejects(fs.stat(path.join(tmp, 'profile/camera-recovery/SESSION')), { code: 'ENOENT' }, 'failed open does not lock a new session')
    failLive = false
    const recovery = path.join(tmp, 'profile/camera-recovery')
    await fs.mkdir(recovery, { recursive: true })
    await fs.writeFile(path.join(recovery, 'SESSION'), 'old session')
    await fs.writeFile(path.join(recovery, 'UNCERTAIN'), 'old uncertainty')
    await Cameras.open('tether:digicamcontrol', () => { frames++ }, () => {})
    await new Promise(r => setTimeout(r, 250)); assert.ok(frames > 0, 'live JPEG delivered')
    assert.equal(Cameras.recoveryStatus().locked, false, 'old helper markers must not lock digiCamControl')
    assert.deepEqual(await Promise.all(['SESSION', 'UNCERTAIN'].map(n => fs.readFile(path.join(recovery, n), 'utf8'))), ['old session', 'old uncertainty'])
    for (let i = 1; i <= 4; i++) {
      const result = await Cameras.shoot(output)
      assert.deepEqual(Buffer.from(result.jpeg), jpeg(i), 'original bytes unchanged')
    }
    assert.equal(shots, 4, 'one trigger per shot')
    assert.equal(new Set(dirs).size, 4, 'new directory for each shot')
    for (let i = 0; i < 4; i++) assert.deepEqual(await fs.readFile(path.join(dirs[i], 'shot.jpg')), jpeg(i + 1), 'service copy remains recoverable')
    assert.equal((await fs.readdir(path.join(output, '.camera-recovery'))).filter(n => n.endsWith('.jpg')).length, 4)
    const beforeFrames = frames; await new Promise(r => setTimeout(r, 250)); assert.ok(frames > beforeFrames, 'live view resumes')
    const concurrent = Cameras.shoot(output)
    await assert.rejects(Cameras.shoot(output), e => e.code === 'DEVICE_BUSY')
    await concurrent; assert.equal(shots, 5, 'overlapping requests trigger only once')
    failSet = true
    await assert.rejects(Cameras.shoot(output), /prepare capture folder:.*503.*No shutter was sent/)
    assert.equal(shots, 5, 'folder failure does not trigger')
    failSet = false; hanging = true
    await assert.rejects(Cameras.shoot(output), /send capture:.*may have fired/)
    assert.equal(shots, 6, 'timeout does not retry')
    assert.equal(Cameras.recoveryStatus().locked, false)
    hanging = false
    const after = await Cameras.shoot(output)
    assert.deepEqual(Buffer.from(after.jpeg), jpeg(7))
    assert.equal(shots, 7, 'explicit later attempt triggers once')
    await Cameras.close()
    assert.deepEqual(await Promise.all(['SESSION', 'UNCERTAIN'].map(n => fs.readFile(path.join(recovery, n), 'utf8'))), ['old session', 'old uncertainty'], 'old markers remain unchanged')
    noFile = true
    const direct = require('../digicamcontrol').createDigiCamControl(() => {}, () => {})
    await assert.rejects(direct.capture(path.join(tmp, 'stale')), /Timed out waiting/)
    assert.equal(shots, 8, 'stale lastcaptured is not attributed to the new shot and is not retried')
    await direct.close()
    console.log('digiCamControl fake HTTP: live, four originals, unique folders, stale markers, step errors, timeout/no auto retry and manual retry ok')
  } finally {
    Object.defineProperty(process, 'platform', originalPlatform); Module._load = originalLoad; child.spawn = originalSpawn
    server.closeAllConnections(); await new Promise(r => server.close(r)); await fs.rm(tmp, { recursive: true, force: true })
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; server.closeAllConnections(); server.close() })
