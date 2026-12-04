const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
let notice = ''
const provider = { disconnect: async () => {}, connect: async () => {}, startLiveView: async () => ({ stream: 'fallback' }) }
const info = { textContent: '' }
const context = { createWebcamProvider: () => provider, navigator: { mediaDevices: {} }, video: {}, canvas: () => ({}), settings: { mirror: false }, document: { createElement: () => ({ getContext: () => ({}) }), querySelector: () => info }, booth: { onCameraFrame: () => {}, onCameraState: () => {}, camera: { open: async () => { throw new Error("Error invoking remote method 'camera:open': Error: another program is using the camera") }, close: async () => {} } }, toast: s => { notice = s }, addEventListener: () => {}, setInterval: () => {}, screen: () => 'attract' }
vm.runInNewContext(fs.readFileSync('camera.js', 'utf8') + '\nglobalThis.cameraUnderTest = Camera', context)
;(async () => {
  assert.equal(await context.cameraUnderTest.open('tether:gphoto:Canon EOS 5D Mark III'), 'fallback')
  assert.match(notice, /another program is using the camera/)
  assert.match(info.textContent, /another program is using the camera/)
  assert.match(await context.cameraUnderTest.info(), /another program is using the camera/)
  await context.cameraUnderTest.open('')
  assert.doesNotMatch(await context.cameraUnderTest.info(), /another program/)
  console.log('camera open error visible and cleared ok')
})().catch(e => { console.error(e); process.exitCode = 1 })
