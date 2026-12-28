#!/usr/bin/env node
/**
 * Runs every test/**\/*.test.ts with Node's built-in test runner (node:test) through ts-node.
 * Node 20 does not expand globs for --test, so the files are collected here.
 *
 *   npm run test:unit              all tests
 *   npm run test:unit -- commission only files whose path contains "commission"
 *   npm run test:db                also run the MySQL tests (*.db.test.ts) on a throwaway database
 */
const fs = require('fs')
const path = require('path')
const { spawnSync } = require('child_process')

const root = path.join(__dirname, '..')
const testDir = path.join(root, 'test')
const args = process.argv.slice(2)
// --db: also run the MySQL tests (*.db.test.ts) against a throwaway database
const withDb = args.includes('--db')
const filter = args.find(a => !a.startsWith('--'))

const collect = (dir) => fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return collect(full)
    return entry.name.endsWith('.test.ts') ? [full] : []
})

const files = collect(testDir).filter(f => !filter || f.includes(filter)).sort()
if (!files.length) {
    console.error('No test files found')
    process.exit(1)
}

const result = spawnSync(process.execPath, [
    '--require', 'ts-node/register',
    '--require', 'tsconfig-paths/register',
    '--test',
    ...files,
], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, TS_NODE_PROJECT: path.join(testDir, 'tsconfig.json'), TS_NODE_FILES: 'true', ...(withDb ? { RUN_DB_TESTS: '1' } : {}) },
})
process.exit(result.status ?? 1)
