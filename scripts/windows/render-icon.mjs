import { createRequire } from 'node:module'
import { resolve } from 'node:path'
import { readFile } from 'node:fs/promises'

const [svg, output, dependencyRoot] = process.argv.slice(2).map(path => resolve(path))
const require = createRequire(resolve(dependencyRoot, 'package.json'))
const sharp = require('sharp')
await sharp(await readFile(svg)).resize(512, 512).png().toFile(output)
