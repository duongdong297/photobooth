import { spawn } from 'node:child_process'
import { once } from 'node:events'
import http from 'node:http'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import assert from 'node:assert/strict'
import electron from 'electron'
const root = path.resolve(import.meta.dirname, '..'), tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'dcc-gui-'))
const profile = path.join(tmp, 'profile'), output = path.join(tmp, 'photos'), demo = process.argv[2] || tmp
await fs.mkdir(demo, { recursive: true })
const recovery = path.join(profile, 'camera-recovery')
await fs.mkdir(recovery, { recursive: true })
await fs.writeFile(path.join(recovery, 'SESSION'), 'old session')
await fs.writeFile(path.join(recovery, 'UNCERTAIN'), 'old uncertainty')
const source = await fs.readFile(path.join(root, 'test/portrait.jpg')), expected = []
let folder = '', shots = 0
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1'), slc = u.searchParams.get('slc')
  if (u.pathname === '/session.json') return res.end('{}')
  if (u.pathname === '/liveview.jpg') return res.end(source)
  if (slc === 'set') { folder = u.searchParams.get('param2'); return res.end('OK') }
  if (slc === 'capture') {
    const image = Buffer.concat([source.subarray(0, 2), Buffer.from([255, 254, 0, 3, ++shots]), source.subarray(2)])
    expected.push(image); await fs.writeFile(path.join(folder, 'shot.jpg'), image); return res.end('OK')
  }
  if (slc === 'get') return res.end('shot.jpg')
  res.end('OK')
})
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(5513, '127.0.0.1', resolve) })
const env = { ...process.env, BOOTH_BACKGROUND: '1', BOOTH_UPDATES: 'http://127.0.0.1:1/', BOOTH_MODELS: 'file:///no-models' }
delete env.BOOTH_SIM_CAMERA
const proc = spawn(electron, [path.join(root, 'test-fixtures/dcc-electron-main.js'), `--user-data-dir=${profile}`, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--use-mock-keychain', '--remote-debugging-port=9346'], { env, stdio: ['ignore', 'ignore', 'pipe'] })
let errors = ''; proc.stderr.on('data', d => { errors += d })
const sleep = ms => new Promise(r => setTimeout(r, ms))
let ws
try {
  let page
  for (let i = 0; i < 60 && !page; i++) { await sleep(500); if (proc.exitCode !== null) throw Error(`Electron exited ${proc.exitCode}: ${errors.slice(-1000)}`); page = await fetch('http://127.0.0.1:9346/json/list').then(r => r.json()).then(a => a.find(p => p.type === 'page' && p.url.endsWith('index.html'))).catch(() => null) }
  assert.ok(page, 'Electron CDP page not found')
  ws = new WebSocket(page.webSocketDebuggerUrl); await once(ws, 'open')
  let seq = 0
  const cdp = (method, params = {}) => new Promise((resolve, reject) => { const id = ++seq, timer = setTimeout(() => reject(Error('CDP timeout')), 10000); const on = ev => { const m = JSON.parse(ev.data); if (m.id !== id) return; ws.removeEventListener('message', on); clearTimeout(timer); if (m.error || m.result?.exceptionDetails) reject(Error(JSON.stringify(m.error || m.result.exceptionDetails))); else resolve(m.result) }; ws.addEventListener('message', on); ws.send(JSON.stringify({ id, method, params })) })
  const evaluate = async expression => (await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result.value
  const until = async (expr, timeout = 30000) => { const end = Date.now() + timeout; while (Date.now() < end) { if (await evaluate(expr).catch(() => false)) return; await sleep(200) } throw Error('timeout: ' + expr) }
  await until(`typeof Setup !== 'undefined' && document.querySelector('#setup').open`)
  for (let i = 0; i < 4; i++) await evaluate(`document.querySelector('#setupNext').click()`)
  await until(`screen() === 'attract' && video.videoWidth > 0`)
  await evaluate(`booth.saveSettings({ ...settings, cameraId: 'tether:digicamcontrol', outputDir: ${JSON.stringify(output)}, eventName: 'DCC fake', templateId: 'builtin:classic-strip', countdown: 0, betweenShots: 0, noBlink: false, enhance: false, autoPrint: false }).then(s => { settings = s; return applySettings() })`)
  await until(`Camera.controlled() && video.videoWidth > 0`)
  await evaluate('requestSettings()'); await until(`document.querySelector('#settings').open`)
  await evaluate(`showSection('Camera')`); await until(`!document.querySelector('#testShot').hidden`)
  await evaluate(`document.querySelector('#testShot').click()`)
  await until(`document.querySelector('#cameraInfo').textContent.startsWith('Test shot:')`, 30000)
  assert.equal(shots, 1, 'Test shot triggers exactly once despite old markers')
  await evaluate(`document.querySelector('#settings').close()`)
  await evaluate(`document.querySelector('#attract').click()`)
  await until(`screen() === 'review'`, 45000); await evaluate('current.saved')
  assert.equal(shots, 5, 'one Test shot plus four session triggers')
  const files = (await fs.readdir(output, { recursive: true })).filter(f => f.endsWith('.jpg') && !f.split(path.sep).includes('.camera-recovery'))
  assert.equal(files.length, 5, 'four originals plus composite')
  const originals = files.filter(f => /^[1-4]\.jpg$/.test(path.basename(f))).sort(); assert.equal(originals.length, 4)
  for (let i = 0; i < 4; i++) assert.deepEqual(await fs.readFile(path.join(output, originals[i])), expected[i + 1])
  await fs.writeFile(path.join(demo, 'dcc-review.png'), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).data, 'base64'))
  assert.deepEqual(await Promise.all(['SESSION', 'UNCERTAIN'].map(n => fs.readFile(path.join(recovery, n), 'utf8'))), ['old session', 'old uncertainty'])
  console.log('DCC fake HTTP GUI: stale markers, Test shot, four originals and composite ok')
} finally {
  ws?.close(); if (proc.exitCode === null) { proc.kill(); await once(proc, 'exit').catch(() => {}) }
  server.closeAllConnections(); await new Promise(r => server.close(r)); await fs.rm(tmp, { recursive: true, force: true })
}
