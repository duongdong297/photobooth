// Test-only provider; live view uses the fake stream supplied by the harness.
function createMockCameraProvider({ stream, createCanvas }) {
  let connected = false, status = 'disconnected'
  const listeners = new Set(), calls = []
  const device = { id: 'mock', label: 'Mock camera', provider: 'mock', capabilities: { liveView: true, still: 'fixture' } }
  const update = value => { status = value; for (const listener of listeners) listener(status) }
  const error = (code, message) => Object.assign(new Error(message), { code })
  return {
    calls, failShot: null,
    async listDevices() { return [device] },
    async connect() { update('connecting'); connected = true; update('ready'); return device },
    async disconnect() { connected = false; update('disconnected') },
    async startLiveView() { if (!connected) throw error('NOT_CONNECTED', 'Mock camera disconnected'); return { kind: 'stream', stream } },
    async stopLiveView() {},
    async captureStill({ sessionId, shotId }) {
      if (!connected) throw error('NOT_CONNECTED', 'Mock camera disconnected')
      update('capturing'); calls.push({ sessionId, shotId })
      if (shotId.endsWith(`-${this.failShot}`)) { update('error'); throw error('TRANSFER_FAILED', 'Mock capture failed') }
      const image = createCanvas(320, 240), ctx = image.getContext('2d')
      ctx.fillStyle = ['red', 'green', 'blue', 'orange'][(Number(shotId.split('-').pop()) - 1) % 4]
      ctx.fillRect(0, 0, 320, 240); update('ready')
      return { kind: 'frame', shotId, image }
    },
    subscribeStatus(listener) { listeners.add(listener); return () => listeners.delete(listener) },
  }
}
if (typeof module !== 'undefined') module.exports = { createMockCameraProvider }
