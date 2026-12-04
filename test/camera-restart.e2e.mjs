// Real Electron and simulated helper: a clean exit unlocks, an uncertain exit stays locked.
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import electron from 'electron'

const root = path.resolve(import.meta.dirname, '..'), tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'booth-restart-'))
const profile = path.join(tmp, 'profile'), output = path.join(tmp, 'photos'), demo = process.argv[2] || tmp
const sleep = ms => new Promise(r => setTimeout(r, ms))
await fs.mkdir(profile); await fs.mkdir(demo, { recursive: true })
await fs.writeFile(path.join(profile, 'settings.json'), JSON.stringify({ eventName: 'Test', outputDir: output }))
const env = { ...process.env, BOOTH_SIM_CAMERA: path.join(root, 'test/portrait.jpg'), BOOTH_BACKGROUND: '1', BOOTH_CAMERA_TIMEOUT: '4000', IOLIBS: path.join(root, 'camera-helper/build/gphoto/test-iolibs'), VCAMERADIR: path.join(tmp, 'card') }
await fs.mkdir(env.VCAMERADIR)
let proc, ws
async function start() {
  proc = spawn(electron, [path.join(root, 'test-fixtures/electron-main.js'), `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-mock-keychain', '--remote-debugging-port=9334'], { env, stdio: 'ignore' })
  let page
  for (let i = 0; i < 100 && !page; i++) {
    await sleep(200)
    page = await fetch('http://127.0.0.1:9334/json/list').then(r => r.json()).then(p => p.find(x => x.type === 'page' && x.url.endsWith('index.html'))).catch(() => null)
  }
  assert.ok(page, 'Electron CDP page not found')
  ws = new WebSocket(page.webSocketDebuggerUrl); await once(ws, 'open')
  let seq = 0; const pending = new Map()
  ws.addEventListener('message', e => { const msg = JSON.parse(e.data); if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id) } })
  const call = (method, params = {}) => new Promise(resolve => { const id = ++seq; pending.set(id, resolve); ws.send(JSON.stringify({ id, method, params })) })
  const evaluate = async expression => {
    const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (result.result.exceptionDetails) throw Error(result.result.exceptionDetails.exception?.description || 'evaluation failed')
    return result.result.result.value
  }
  for (let i = 0; i < 100; i++) { if (await evaluate('typeof booth !== "undefined" && !!booth.camera').catch(() => false)) break; await sleep(100) }
  return { call, evaluate }
}
async function stop(evaluate) {
  const exited = once(proc, 'exit'); evaluate('booth.quit()').catch(() => {}); const [code] = await exited; ws.close(); assert.equal(code, 0)
}
try {
  let page = await start()
  await page.evaluate(`booth.camera.open('tether:sim')`)
  assert.ok(await page.evaluate('booth.camera.shoot().then(r => r.jpeg.byteLength)') > 0)
  await stop(page.evaluate)
  await assert.rejects(fs.stat(path.join(profile, 'camera-recovery/SESSION')), { code: 'ENOENT' })
  page = await start(); await page.evaluate(`booth.camera.open('tether:sim')`)
  let n = await page.evaluate(`booth.camera.sim('stats').then(s => s.triggers)`)
  assert.ok(await page.evaluate('booth.camera.shoot().then(r => r.jpeg.byteLength)') > 0)
  assert.equal(await page.evaluate(`booth.camera.sim('stats').then(s => s.triggers)`) - n, 1)
  await page.evaluate(`booth.camera.sim('incomplete-next')`)
  assert.match(await page.evaluate(`booth.camera.shoot().then(() => 'unexpected', e => e.message)`), /incomplete camera JPEG/i)
  const dir = await page.evaluate(`booth.camera.sim('stats').then(s => s.dir)`), files = await fs.readdir(dir)
  const incomplete = path.join(dir, files.find(f => f.endsWith('.jpg'))), before = await fs.readFile(incomplete)
  await stop(page.evaluate)
  page = await start(); await page.evaluate(`booth.camera.open('tether:sim')`)
  n = await page.evaluate(`booth.camera.sim('stats').then(s => s.triggers)`)
  assert.match(await page.evaluate(`booth.camera.shoot().then(() => 'unexpected', e => e.message)`), /previous shutter outcome/i)
  assert.equal(await page.evaluate(`booth.camera.sim('stats').then(s => s.triggers)`), n)
  assert.deepEqual(await fs.readFile(incomplete), before)
  const screenshot = await page.call('Page.captureScreenshot', { format: 'jpeg', quality: 85 })
  await fs.writeFile(path.join(demo, 'restart-locked.jpg'), Buffer.from(screenshot.result.data, 'base64'))
  await stop(page.evaluate)
  console.log('clean quit/restart: one simulated trigger; uncertain quit/restart: locked, no trigger, recovery unchanged')
} finally {
  ws?.close(); if (proc && proc.exitCode === null) proc.kill('SIGKILL')
  await fs.rm(tmp, { recursive: true, force: true })
}
