/**
 * Resolves the "@/..." import alias for the compiled build (tsc does not rewrite it).
 * Used as: node -r ./scripts/alias.js build/index.js
 *   @/x → build/x
 */
const Module = require('module')
const path = require('path')

const buildRoot = path.join(__dirname, '..', 'build')
const originalResolve = Module._resolveFilename

Module._resolveFilename = function (request, ...rest) {
    if (typeof request === 'string' && request.startsWith('@/')) request = path.join(buildRoot, request.slice(2))
    return originalResolve.call(this, request, ...rest)
}
