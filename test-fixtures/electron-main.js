// Harness-only overrides: the actual import handler still copies the selected folder.
const { app, dialog, ipcMain, BrowserWindow } = require('electron')
const fs = require('node:fs/promises')
const path = require('node:path')
app.setVersion(require('../package.json').version)
const loadFile = BrowserWindow.prototype.loadFile
BrowserWindow.prototype.loadFile = function (file, options) { return loadFile.call(this, path.resolve(__dirname, '..', file), options) }
dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [process.env.BOOTH_TEST_TEMPLATE] })
const handle = ipcMain.handle.bind(ipcMain)
ipcMain.handle = (channel, listener) => handle(channel, channel === 'print'
  ? async (_event, ...args) => { await fs.writeFile(process.env.BOOTH_TEST_PRINT, JSON.stringify(args)); return null }
  : listener)
require(path.join(__dirname, '..', 'main.js'))
