/* Camera provider contract: device discovery, connection, live view, still capture and status. */
/** @typedef {{id: string, label: string, provider: string, capabilities: {liveView: boolean, still: string}}} Device */
/** @typedef {{kind: 'stream', stream: MediaStream}|{kind: 'jpeg', subscribe: Function}} LiveView */
/** @typedef {{shotId: string, kind: 'frame', image: HTMLCanvasElement}|{shotId: string, kind: 'jpeg', assetId: string}} StillResult */
/** @typedef {Error & {code: string}} CameraError */
function createWebcamProvider({ mediaDevices, video, createCanvas, isMirrored }) {
  let stream, generation = 0, status = 'disconnected'
  const listeners = new Set()
  const setStatus = value => { status = value; for (const listener of listeners) listener(status) }
  const error = (code, message) => Object.assign(new Error(message), { code })
  const stop = s => s?.getTracks().forEach(track => track.stop())
  return {
    async listDevices() {
      return (await mediaDevices.enumerateDevices()).filter(d => d.kind === 'videoinput').map((d, i) => ({ id: d.deviceId, label: d.label || `Camera ${i + 1}`, provider: 'webcam', capabilities: { liveView: true, still: 'frame' } }))
    },
    async connect(deviceId) {
      const token = ++generation
      stop(stream); stream = null; setStatus('connecting')
      const size = { width: { ideal: 3840 }, height: { ideal: 2160 } }
      let next
      try {
        try { next = await mediaDevices.getUserMedia({ video: { ...size, deviceId: deviceId ? { exact: deviceId } : undefined } }) }
        catch { if (token !== generation) throw error('CANCELLED', 'Camera connection cancelled.'); next = await mediaDevices.getUserMedia({ video: size }) }
      } catch (e) {
        if (token !== generation) throw error('CANCELLED', 'Camera connection cancelled.')
        setStatus('error'); throw error('NOT_CONNECTED', 'No camera found.')
      }
      if (token !== generation) { stop(next); throw error('CANCELLED', 'Camera connection cancelled.') }
      stream = next; setStatus('ready')
      return { id: deviceId || '', label: '', provider: 'webcam', capabilities: { liveView: true, still: 'frame' } }
    },
    async disconnect() { ++generation; stop(stream); stream = null; setStatus('disconnected') },
    async startLiveView() { if (!stream) throw error('NOT_CONNECTED', 'No camera found.'); return { kind: 'stream', stream } },
    async stopLiveView() {},
    async captureStill({ shotId }) {
      if (!stream || !video.videoWidth || !video.videoHeight) throw error('NOT_CONNECTED', 'Camera is starting, try again in a moment.')
      setStatus('capturing')
      try {
        const image = createCanvas(video.videoWidth, video.videoHeight), ctx = image.getContext('2d')
        if (isMirrored()) ctx.setTransform(-1, 0, 0, 1, image.width, 0)
        ctx.drawImage(video, 0, 0)
        return { kind: 'frame', shotId, image }
      } finally { setStatus('ready') }
    },
    subscribeStatus(listener) { listeners.add(listener); return () => listeners.delete(listener) },
  }
}
if (typeof module !== 'undefined') module.exports = { createWebcamProvider }
