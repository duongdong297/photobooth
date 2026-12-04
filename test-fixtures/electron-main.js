// Harness-only overrides: the actual import handler still copies the selected folder.
const { app, dialog, ipcMain, BrowserWindow } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
app.setVersion(require('../package.json').version)
const loadFile = BrowserWindow.prototype.loadFile
BrowserWindow.prototype.loadFile = function (file, options) { return loadFile.call(this, path.resolve(__dirname, '..', file), options) }
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.BOOTH_TEST_TEMPLATE] })
const showMessageBox = dialog.showMessageBox.bind(dialog)
let recoveryPrompt = 0
dialog.showMessageBox = (...args) => {
  const options = args.at(-1)
  if (process.env.BOOTH_TEST_RECOVERY_CONFIRM === '1' && options.message === 'Confirm camera recovery') {
    const n = ++recoveryPrompt
    return Promise.resolve(n === 1 ? { response: 0, checkboxChecked: false } : n === 2 ? { response: 1, checkboxChecked: true } : { response: 0, checkboxChecked: true })
  }
  return showMessageBox(...args)
}
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, listener) => handle(channel, channel === 'print'
  ? async (_event, ...args) => { await fs.writeFile(process.env.BOOTH_TEST_PRINT, JSON.stringify(args)); return null }
  : listener)
require(path.join(__dirname, '..', 'main.js'))
