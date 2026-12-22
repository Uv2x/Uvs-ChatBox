// Loaded before every test file (see "test" in package.json): without
// Electron, electron-log would write to the real app's log file.
const log = require('electron-log');
log.transports.file.level = false;
