const e = require('electron'); console.log('keys', Object.keys(e).slice(0,10)); console.log('app', typeof e.app); e.app.whenReady().then(()=>{console.log('ready ok'); e.app.quit();});
