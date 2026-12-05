// Cameras the booth controls itself, next to the webcams the page finds on its own: live view comes in as JPEG
// frames, and a photo is taken with the camera's own shutter (and flash) and arrives as the camera's full-resolution
// JPEG. The camera makers' SDKs (Sony's and Nikon's so far) run in camera-helper (camera-helper/main.cpp), a program of
// its own, so a crash or hang in one can't take the booth down: when it crashes or stops answering, it's restarted and
// the camera opened again.
// BOOTH_SIM_CAMERA=<photo.jpg> adds a simulated camera showing that photo, for development and tests.
const { app, nativeImage } = require('electron')
const { spawn } = require('node:child_process')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { randomUUID } = require('node:crypto')
const { createCameraRecovery } = require('./camera-recovery')
const DigiCamControl = require('./digicamcontrol')

const sleep = ms => new Promise(r => setTimeout(r, ms))
const EXE = process.platform === 'win32' ? 'camera-helper.exe' : 'camera-helper'
const bin = () => path.join(...(app.isPackaged ? [process.resourcesPath, 'camera-helper'] : [__dirname, 'camera-helper', 'build', process.platform === 'win32' ? 'win' : 'mac']), 'bin', EXE)
const TIMEOUT = Number(process.env.BOOTH_CAMERA_TIMEOUT) || 15000 // for any answer, a shot included
// Looking for cameras is the SDKs' slow step (nearly 2 s with nothing plugged in, more on a busy computer), so a
// shortened TIMEOUT doesn't apply to it: a list cut short would come back empty.
const LOOK = Math.max(TIMEOUT, 15000)
const dir = path.join(os.tmpdir(), `booth-camera-${process.pid}`) // simulated preview only
const recoveryRoot = path.join(app.getPath('userData'), 'camera-recovery')
const recovery = createCameraRecovery(recoveryRoot)

let helper = null, calls = new Map(), seq = 0
let taking = false, uncertain = false, generation = 0, shuttingDown = false, closing = null
let want = null, challenge = null // the camera the page has open: { id, frame, state, ready }

// The simulated camera's pictures: its live view at 1024 px wide, and photos at 20 megapixels. Made once.
let simmed
const simFiles = () => (simmed ??= makeSimFiles())
async function makeSimFiles() {
  const img = nativeImage.createFromPath(process.env.BOOTH_SIM_CAMERA), { width, height } = img.getSize()
  if (img.isEmpty()) throw new Error(`BOOTH_SIM_CAMERA: can't read ${process.env.BOOTH_SIM_CAMERA}`)
  const k = Math.sqrt(20e6 / (width * height)), live = path.join(dir, 'sim-live.jpg'), photo = path.join(dir, 'sim-photo.jpg')
  await fs.writeFile(live, img.resize({ width: 1024 }).toJPEG(80))
  await fs.writeFile(photo, img.resize({ width: Math.round(width * k), height: Math.round(height * k) }).toJPEG(90))
  return [live, photo]
}

async function start() {
  if (helper) return helper
  await fs.mkdir(dir, { recursive: true })
  const sim = process.env.BOOTH_SIM_CAMERA ? await simFiles() : []
  const workDir = path.join(recoveryRoot, randomUUID())
  await fs.mkdir(workDir, { recursive: true })
  if (helper) return helper // started meanwhile
  const args = ['--dir', workDir, ...(sim.length ? ['--sim', ...sim] : [])]
  const p = (helper = spawn(bin(), args, { stdio: ['pipe', 'pipe', 'inherit'] }))
  p.workDir = workDir
  let buf = Buffer.alloc(0)
  p.stdout.on('data', d => {
    buf = Buffer.concat([buf, d])
    while (buf.length >= 5 && buf.length >= 5 + buf.readUInt32BE(0)) {
      const n = buf.readUInt32BE(0), kind = buf[4], body = buf.subarray(5, 5 + n)
      buf = buf.subarray(5 + n)
      if (kind === 1) { if (helper === p && want?.ready) want.frame(body) } else message(JSON.parse(body), p)
    }
  })
  p.on('error', () => {}) // not built (or not for this platform): 'exit' follows
  p.on('exit', () => {
    if (helper === p) helper = null
    for (const [id, c] of calls) if (c.proc === p) { clearTimeout(c.timer); calls.delete(id); c.reject(new Error('camera-helper stopped')) }
    if (!shuttingDown && helper === null && want) lost()
  })
  p.stdin.on('error', () => {})
  return p
}

function message(m, proc) {
  if (helper !== proc) return
  if (m.event === 'lost') return lost()
  const c = calls.get(m.id)
  if (!c || c.proc !== proc) return
  calls.delete(m.id)
  clearTimeout(c.timer)
  if (m.ok) c.resolve(m)
  else {
    const error = Object.assign(new Error(m.message), { code: m.error })
    Object.defineProperty(error, 'proc', { value: proc })
    c.reject(error)
  }
}

// One command to the helper. One that isn't answered in time means the helper is stuck: it's stopped (and started again
// on the next call).
async function call(op, arg = '', ms = TIMEOUT) {
  const p = await start()
  return new Promise((resolve, reject) => {
    const id = ++seq
    const timer = setTimeout(() => { calls.delete(id); reject(Object.assign(new Error(`camera-helper didn't answer ${op}`), { code: 'TIMEOUT' })); p.kill('SIGKILL') }, ms)
    calls.set(id, { resolve: value => { Object.defineProperty(value, 'proc', { value: p }); resolve(value) }, reject, timer, proc: p })
    p.stdin.write(`${id} ${op} ${arg}\n`)
  })
}

// The camera went away (cable, battery, helper crash). The page uses the webcam meanwhile; every 2 s the booth looks
// for the camera again and opens it once it's back.
async function lost() {
  if (!want?.ready) return
  const w = want
  w.ready = false
  if (challenge?.owner === w) challenge.lossObserved = true
  generation++
  if (!w.digi) { uncertain = true; await recovery.begin().catch(() => {}) }
  if (want !== w) return
  w.state('lost')
  if (w.digi) { await w.digi.close().catch(() => {}); return }
  while (want === w) {
    await sleep(2000)
    if (want !== w) return
    try {
      const { cameras } = await call('list', '', LOOK)
      if (!cameras.some(c => `tether:${c.id}` === w.id)) {
        if (challenge?.owner === w && challenge.lossObserved) challenge.detached = true
        continue
      }
      await call('open', w.id.slice(7))
      await call('live', '1')
      if (want !== w) return call('close').catch(() => {})
      w.ready = true
      return w.state('ready')
    } catch {}
  }
}

async function list() {
  const devices = await call('list', '', LOOK).then(r => r.cameras.map(c => ({ id: `tether:${c.id}`, name: c.name }))).catch(() => [])
  if (process.platform === 'win32' && await DigiCamControl.available()) devices.push({ id: 'tether:digicamcontrol', name: 'digiCamControl service' })
  return devices
}

// Starts live view. frame(jpeg) gets each frame; state(s) hears 'lost' when the camera goes away and 'ready' when it's back.
async function open(id, frame, state) {
  await close()
  if (!id.startsWith('tether:')) throw new Error('camera not found')
  const epoch = generation
  const isDigi = id === 'tether:digicamcontrol' && process.platform === 'win32'
  const claimed = isDigi ? false : await recovery.claim()
  if (!isDigi && (!claimed || await recovery.hasUncertain())) uncertain = true
  if (epoch !== generation) throw new Error('Camera connection was canceled')
  let digi
  if (isDigi) {
    digi = DigiCamControl.createDigiCamControl(frame, lost)
    try { await digi.live(true) } catch (e) {
      await digi.close().catch(() => {})
      throw new Error(`Enable digiCamControl live view failed: ${e.message}`)
    }
  } else {
    try { await call('open', id.slice(7)) } catch (e) { throw new Error(`Camera open failed: ${e.message}`) }
    if (epoch !== generation) throw new Error('Camera connection was canceled')
    try { await call('live', '1') } catch (e) { throw new Error(`Enable live view failed: ${e.message}`) }
  }
  if (epoch !== generation) { if (digi) await digi.close().catch(() => {}); throw new Error('Camera connection was canceled') }
  want = { id, frame, state, ready: true, digi }
}

async function close() {
  if (closing) return closing
  generation++
  if (!want) return
  const owner = want; want = null
  challenge = null
  if (taking) {
    if (!owner.digi) { uncertain = true; await recovery.begin().catch(() => {}); helper?.kill('SIGKILL') }
    return
  }
  closing = (async () => {
    try {
      if (owner.digi) await owner.digi.close(); else await call('close')
      if (!owner.digi && !uncertain) await recovery.clearSession()
    } catch { if (!owner.digi) uncertain = true }
  })()
  try { await closing } finally { closing = null }
}

async function shoot(outputDir) {
  if (taking) throw Object.assign(new Error('Camera is busy.'), { code: 'DEVICE_BUSY' })
  if (uncertain && !want?.digi) throw Object.assign(new Error('The previous shutter outcome is unknown; reconcile it before another capture.'), { code: 'CAPTURE_UNCERTAIN' })
  if (!want?.ready) throw new Error('camera not connected')
  const owner = want, epoch = generation
  const canonTest = owner.id === 'tether:gphoto:Canon EOS 5D Mark III' || (owner.id === 'tether:sim' && process.env.BOOTH_CANON_TEST_SEQUENCE === '1')
  let paused = false
  taking = true
  try {
    if (!owner.digi) await recovery.begin() // survives a crash after the shutter is sent
    if (owner !== want || !owner.ready || epoch !== generation) throw new Error('Camera disconnected before shutter')
    if (canonTest) { await call('live', '0'); paused = true }
    const result = owner.digi ? await owner.digi.capture(recoveryRoot) : await call('shoot', '', owner.id === 'tether:gphoto:Canon EOS 5D Mark III' ? 60000 : TIMEOUT)
    const { file, proc } = result, workDir = owner.digi ? result.workDir : proc.workDir
    if (owner !== want || !owner.ready || epoch !== generation || (!owner.digi && helper !== proc)) throw new Error('Stale camera reply after disconnect')
    if (typeof file !== 'string' || path.dirname(path.resolve(file)) !== path.resolve(workDir)) throw new Error('Invalid camera transfer path')
    const stat = await fs.lstat(file)
    if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('Invalid camera transfer file')
    const jpeg = await fs.readFile(file)
    if (jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8 || jpeg.at(-2) !== 0xff || jpeg.at(-1) !== 0xd9) throw new Error('Incomplete camera JPEG transfer')
    const recoveryId = await recovery.stage(file, outputDir, jpeg, !!owner.digi)
    if (owner !== want || !owner.ready || epoch !== generation || (!owner.digi && helper !== proc)) throw new Error('Camera disconnected during transfer')
    if (!owner.digi) await recovery.resolved()
    return { jpeg, recoveryId }
  } catch (error) {
    if (owner.digi) throw error
    if (error.code === 'pre_shutter_unresolved' && error.proc === helper && owner === want && owner.ready && epoch === generation) {
      uncertain = true
      throw Object.assign(new Error(`No shutter was sent for this attempt. An earlier camera event still needs reconciliation. ${error.message}`), { code: 'CAPTURE_UNCERTAIN' })
    }
    if (error.code === 'pre_shutter_safe' && error.proc === helper && owner === want && owner.ready && epoch === generation && !uncertain) {
      let cleared = false
      try { await recovery.resolved(); cleared = true } catch {}
      if (cleared && error.proc === helper && owner === want && owner.ready && epoch === generation && !uncertain)
        throw Object.assign(new Error(`No shutter was sent. ${error.message}`), { code: 'PRE_SHUTTER_SAFE' })
      if (cleared) await recovery.begin().catch(() => {})
    }
    uncertain = true
    throw Object.assign(new Error(`Camera capture failed or timed out; the shutter outcome may be unknown. Reconcile the camera before trying again. ${error.message}`), { code: 'CAPTURE_UNCERTAIN' })
  } finally {
    if (paused && owner === want && owner.ready && epoch === generation && helper) await call('live', '1').catch(() => {})
    if (owner.digi && owner !== want) await owner.digi.close().catch(() => {})
    taking = false
  }
}
const ack = (id, file, originalDir, outputDir) => recovery.ack(id, file, originalDir, outputDir)
const recoveryStatus = () => ({ locked: uncertain && !want?.digi, phase: !challenge ? 'idle' : !challenge.detached ? 'disconnect' : !want?.ready ? 'reconnect' : 'confirm' })
function beginRecovery() {
  if (!uncertain || taking || !want?.ready) throw new Error('Select and connect the locked camera first')
  challenge = { owner: want, lossObserved: false, detached: false }
  return recoveryStatus()
}
function canReconcile() { return !!(uncertain && !taking && challenge?.detached && challenge.owner === want && want?.ready) }
async function reconcile() {
  if (!canReconcile()) throw new Error('Disconnect and reconnect the selected camera before confirming')
  const owner = want, epoch = generation, currentChallenge = challenge
  try {
    await recovery.archiveUncertain(owner.id)
    if (owner !== want || epoch !== generation || challenge !== currentChallenge || !canReconcile()) throw new Error('Camera changed during reconciliation')
    uncertain = false; challenge = null
  } catch (e) { uncertain = true; await recovery.begin().catch(() => {}); throw e }
}
const recoveryDirectory = () => recoveryRoot

const ready = () => { if (!want?.ready) throw new Error('camera not connected') }
async function focus() { ready(); if (!want.digi) await call('focus') }
async function live(on) { ready(); if (want.digi) await want.digi.live(on); else await call('live', on ? '1' : '0') }
// The open camera's name and battery ("AC", "80%" or "").
async function status() { ready(); if (want.digi) return { name: 'digiCamControl service', battery: '' }; const { name, battery } = await call('status'); return { name, battery } }

// The open camera's own settings (Prop in camera-helper/helper.h) and its flash: "ready", "charging", "none" or "".
async function props() { ready(); if (want.digi) return { props: [], flash: '' }; const { props, flash } = await call('props'); return { props, flash } }
// Changes one to the index-th value the camera offers. Checked here: the command goes to the helper as a line of text.
async function set(key, index) {
  ready()
  if (want.digi) throw new Error('Use digiCamControl to change camera settings')
  if (!/^\w+$/.test(key) || !Number.isInteger(index) || index < 0) throw new Error('not a camera setting')
  await call('set', `${key} ${index}`)
}

// Tests only (the simulated camera): unplug, plug, crash or hang.
const sim = async what => {
  if (what === 'reconcile' && process.env.BOOTH_SIM_CAMERA) {
    if (closing) await closing
    await recovery.resolved().catch(e => { if (e.code !== 'ENOENT') throw e })
    await recovery.clearSession().catch(e => { if (e.code !== 'ENOENT') throw e })
    if (want) await recovery.claim()
    uncertain = false; return {}
  }
  return call('sim', what)
}

app.on('before-quit', event => {
  if (shuttingDown || (!want && !closing)) return
  event.preventDefault()
  shuttingDown = true
  close().finally(() => app.quit())
})
app.on('will-quit', () => { shuttingDown = true; helper?.stdin.end(); fs.rm(dir, { recursive: true, force: true }) }) // the helper lets go of the camera and exits

module.exports = { list, open, close, shoot, ack, focus, live, status, props, set, sim, recoveryStatus, beginRecovery, canReconcile, reconcile, recoveryDirectory }
