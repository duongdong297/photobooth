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
let folder, shots = 0, frames = 0, hanging = false, noFile = false, failLive = true
const dirs = []
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1'), slc = u.searchParams.get('slc')
  if (u.pathname === '/session.json') return res.end('{}')
  if (u.pathname === '/liveview.jpg') return res.end(jpeg(0))
  if (u.searchParams.get('CMD') === 'LiveViewWnd_Show' && failLive) { res.statusCode = 503; return res.end('unavailable') }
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
    await Cameras.open('tether:digicamcontrol', () => { frames++ }, () => {})
    await new Promise(r => setTimeout(r, 250)); assert.ok(frames > 0, 'live JPEG delivered')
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
    hanging = true
    await assert.rejects(Cameras.shoot(output), e => e.code === 'CAPTURE_UNCERTAIN')
    await assert.rejects(Cameras.shoot(output), e => e.code === 'CAPTURE_UNCERTAIN')
    assert.equal(shots, 6, 'timeout does not retry or trigger again')
    await Cameras.close()
    hanging = false; noFile = true
    const direct = require('../digicamcontrol').createDigiCamControl(() => {}, () => {})
    await assert.rejects(direct.capture(path.join(tmp, 'stale')), /Timed out waiting/)
    assert.equal(shots, 7, 'stale lastcaptured is not attributed to the new shot and is not retried')
    await direct.close()
    console.log('digiCamControl fake HTTP: live, four originals, unique folders, uncertain timeout/no retry ok')
  } finally {
    Object.defineProperty(process, 'platform', originalPlatform); Module._load = originalLoad; child.spawn = originalSpawn
    server.closeAllConnections(); await new Promise(r => server.close(r)); await fs.rm(tmp, { recursive: true, force: true })
  }
}
run().catch(e => { console.error(e); process.exitCode = 1; server.closeAllConnections(); server.close() })
