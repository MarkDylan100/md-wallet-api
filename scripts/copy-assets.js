/** Copies non-TypeScript assets (src/public) into build/ after tsc. */
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
fs.cpSync(path.join(root, 'src', 'public'), path.join(root, 'build', 'public'), { recursive: true })
console.log('Copied src/public -> build/public')
