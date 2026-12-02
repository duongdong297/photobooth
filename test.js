// Self-check for layout.js and the bundled templates. Run: npm test
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const L = require('./layout.js')

const near = (a, b) => Object.keys(b).forEach(k => assert.ok(Math.abs(a[k] - b[k]) < 1e-6, `${k}: ${a[k]} != ${b[k]}`))
// Test-only XML reader for our own flat files (the app uses DOMParser).
const attrs = s => Object.fromEntries([...s.matchAll(/(\w+)="([^"]*)"/g)].map(m => [m[1], m[2].replace(/&#(\d+);/g, (_, c) => String.fromCharCode(c))]))
const read = xml => L.fromNodes(attrs(/<Template\s([^>]*)>/.exec(xml)[1]), [...xml.matchAll(/<(\w+)\s([^>]*?)\/>/g)].map(m => ({ tag: m[1], attrs: attrs(m[2]) })))

assert.equal(L.argb('#ffffff'), '#FFFFFFFF')
assert.equal(L.argb('80FF0000'), '#80FF0000')
assert.equal(L.argb('red', 'x'), 'x')
assert.equal(L.css('#FFFFFFFF'), 'rgba(255,255,255,1)')
assert.equal(L.css('#80FF0000'), 'rgba(255,0,0,0.502)')
assert.equal(L.css('nope'), 'rgba(0,0,0,0)')

near(L.cover(1920, 1080, 600, 400), { sx: 150, sy: 0, sw: 1620, sh: 1080 })
near(L.cover(1000, 1000, 400, 200), { sx: 0, sy: 250, sw: 1000, sh: 500 })
near(L.contain(1000, 500, 400, 400), { dx: 0, dy: 100, dw: 400, dh: 200 })

assert.equal(L.fillText('{event} – {date} {nope}', { event: 'Gala', date: 'today' }), 'Gala – today {nope}')

const t = L.fromNodes({ Width: '600', Height: '1800' }, [
  { tag: 'Photo', attrs: { PhotoNumber: '2', ZIndex: '1' } },
  { tag: 'Photo', attrs: { PhotoNumber: '1', ZIndex: '0', Opacity: '50', Thickness: '4' } },
  { tag: 'QRCode', attrs: {} },
])
assert.equal(t.shots, 2)
assert.deepEqual(t.elements.map(e => e.photo), [1, 2])
assert.equal(t.elements[0].opacity, 50)
assert.equal(t.elements[0].strokeWidth, 4)
assert.equal(t.dpi, 300)
assert.throws(() => L.fromNodes({}, [{ tag: 'Text', attrs: {} }]), /no photo slots/)

// Serializer round-trip, including characters that need escaping.
const edited = {
  name: 'Tom & Jerry "party"', width: 1800, height: 1200, dpi: 300, background: '#FF102030',
  elements: [
    L.element('Photo', { PhotoNumber: 1, Left: 10, Top: 20, Width: 300, Height: 200, Rotation: -5, KeepAspect: 'True' }),
    L.element('Text', { Text: 'Line <1>\nLine 2', FontName: 'Arial', FontSize: 40, FontColor: '#FFABCDEF', TextAlignment: 'Right' }),
    L.element('Image', { ImagePath: 'frame.png', Opacity: 80 }),
    L.element('Ellipse', { Fill: '#80FF0000', Thickness: 3, ShadowEnabled: 'True' }),
  ],
}
const back = read(L.toXml(edited))
assert.equal(back.name, edited.name)
assert.equal(back.background, edited.background)
assert.deepEqual(back.elements.map(e => ({ ...e, z: 0 })), edited.elements.map(e => ({ ...e, z: 0 })))

// Bundled templates parse and stay inside the canvas.
for (const d of fs.readdirSync(path.join(__dirname, 'templates'))) {
  const tpl = read(fs.readFileSync(path.join(__dirname, 'templates', d, 'template.xml'), 'utf8'))
  for (const e of tpl.elements) {
    assert.ok(e.x >= 0 && e.y >= 0 && e.x + e.w <= tpl.width && e.y + e.h <= tpl.height, `${d}: ${e.name} out of bounds`)
  }
}

console.log('ok')

async function cameraTests() {
  const { createWebcamProvider } = require('./camera.js')
  const stopped = [], calls = []
  const stream = n => ({ getTracks: () => [{ stop: () => stopped.push(n) }] })
  const video = { videoWidth: 0, videoHeight: 0 }
  const ctx = { setTransform(...args) { this.transform = args }, drawImage() {} }
  const provider = createWebcamProvider({ mediaDevices: {
    enumerateDevices: async () => [{ kind: 'audioinput' }, { kind: 'videoinput', deviceId: 'cam', label: 'Cam' }],
    getUserMedia: async opts => { calls.push(opts); if (calls.length === 1) throw Error('missing'); return stream(calls.length) },
  }, video, createCanvas: (width, height) => ({ width, height, getContext: () => ctx }), isMirrored: () => true })
  assert.equal((await provider.listDevices())[0].id, 'cam')
  await provider.connect('old')
  assert.equal(calls.length, 2)
  await assert.rejects(provider.captureStill({ shotId: '1' }), e => e.code === 'NOT_CONNECTED')
  video.videoWidth = 640; video.videoHeight = 480
  const result = await provider.captureStill({ shotId: '1' })
  assert.equal(result.image.width, 640); assert.equal(result.shotId, '1'); assert.deepEqual(ctx.transform, [-1, 0, 0, 1, 640, 0])
  await provider.connect(); await provider.disconnect(); assert.deepEqual(stopped, [2, 3])
  const failed = createWebcamProvider({ mediaDevices: { getUserMedia: async () => { throw Error('no') } }, video, createCanvas: () => {}, isMirrored: () => false })
  await assert.rejects(failed.connect('old'), e => e.code === 'NOT_CONNECTED')
  let resolveFirst
  const late = createWebcamProvider({ mediaDevices: { getUserMedia: () => new Promise(r => { resolveFirst = r }) }, video, createCanvas: () => {}, isMirrored: () => false })
  const pending = late.connect(); await late.disconnect(); resolveFirst(stream('late'))
  await assert.rejects(pending, e => e.code === 'CANCELLED'); assert.ok(stopped.includes('late'))
  console.log('camera ok')
}
cameraTests().catch(e => { console.error(e); process.exitCode = 1 })

async function mockCameraTests() {
  const { createMockCameraProvider } = require('./test-fixtures/mock-camera.js')
  const events = [], stream = {}, mock = createMockCameraProvider({ stream, createCanvas: () => ({ getContext: () => ({ fillRect() {} }) }) })
  const unsubscribe = mock.subscribeStatus(s => events.push(s))
  await assert.rejects(mock.captureStill({ shotId: 'x-1' }), e => e.code === 'NOT_CONNECTED')
  assert.equal((await mock.listDevices())[0].capabilities.still, 'fixture')
  await mock.connect(); assert.equal((await mock.startLiveView()).stream, stream)
  mock.failShot = 2; await assert.rejects(mock.captureStill({ sessionId: 'x', shotId: 'x-2' }), e => e.code === 'TRANSFER_FAILED')
  mock.failShot = null; assert.equal((await mock.captureStill({ sessionId: 'y', shotId: 'y-1' })).shotId, 'y-1')
  await mock.stopLiveView(); await mock.disconnect(); unsubscribe()
  assert.deepEqual(events, ['connecting', 'ready', 'capturing', 'error', 'capturing', 'ready', 'disconnected'])
  console.log('mock camera ok')
}
mockCameraTests().catch(e => { console.error(e); process.exitCode = 1 })
