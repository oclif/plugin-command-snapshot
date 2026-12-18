import {captureOutput} from '@oclif/test'
import {expect} from 'chai'
import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import path from 'node:path'
import {type Schema} from 'ts-json-schema-generator'

import SchemaCompare from '../../src/commands/schema/compare.js'
import SchemaGenerate from '../../src/commands/schema/generate.js'

describe('schema project tsconfig', () => {
  let root: string
  let exitCode: typeof process.exitCode

  beforeEach(() => {
    exitCode = process.exitCode
    root = mkdtempSync(path.join(tmpdir(), 'oclif-schema-'))
    const files = {
      'lib/commands/test.js': 'export default class TestCommand { static run() {} }',
      'node_modules/outcomes/internal/tooling.d.ts': "export type Outcome = 'Pass' | 'Fail' | 'CompileFail' | 'Skip'",
      'node_modules/outcomes/package.json': JSON.stringify({
        exports: {'./tooling': {types: './internal/tooling.d.ts'}},
        type: 'module',
      }),
      'package.json': JSON.stringify({
        name: 'schema-tsconfig-fixture',
        oclif: {commands: './lib/commands'},
        type: 'module',
        version: '1.0.0',
      }),
      'src/commands/test.ts': `
        import type {Outcome} from '#outcome'
        export type TestResult = {Outcome: Outcome}
        export default class TestCommand {
          async run(): Promise<TestResult> { return {Outcome: 'Pass'} }
        }
      `,
      'src/outcome.ts': "export type {Outcome} from 'outcomes/tooling'",
      'tsconfig.base.json': JSON.stringify({
        compilerOptions: {module: 'Node16', moduleResolution: 'Node16', paths: {'#outcome': ['./src/outcome.ts']}},
      }),
      'tsconfig.json': JSON.stringify({extends: './tsconfig.base.json'}),
    }
    for (const [name, content] of Object.entries(files)) {
      const file = path.join(root, name)
      mkdirSync(path.dirname(file), {recursive: true})
      writeFileSync(file, content)
    }
  })

  afterEach(() => {
    process.exitCode = exitCode
    rmSync(root, {force: true, recursive: true})
  })

  it('uses inherited compiler options to generate and compare an exported union', async () => {
    const directory = path.join(root, 'schemas')
    const args = [`--filepath=${directory}`]
    const generated = await captureOutput(async () => SchemaGenerate.run(args, {root}))
    expect(generated.error).to.be.undefined

    const file = path.join(directory, 'test.json')
    const schema = JSON.parse(readFileSync(file, 'utf8')) as Schema
    const {definitions} = schema
    const testResult = definitions?.TestResult
    assert.ok(definitions && typeof testResult === 'object' && testResult.properties)
    expect(testResult.properties.Outcome).to.deep.equal({$ref: '#/definitions/Outcome'})
    expect(definitions.Outcome).to.deep.equal({enum: ['Pass', 'Fail', 'CompileFail', 'Skip'], type: 'string'})

    const unchanged = await captureOutput(async () => SchemaCompare.run(args, {root}))
    expect(unchanged.error).to.be.undefined
    expect(unchanged.result).to.deep.equal([])

    testResult.properties.Outcome = {}
    delete definitions.Outcome
    writeFileSync(file, JSON.stringify(schema))

    const weakened = await captureOutput(async () => SchemaCompare.run(args, {root}))
    expect(weakened.error).to.be.undefined
    expect(weakened.stdout).to.contain('Found the following schema changes:')
    expect(process.exitCode).to.equal(1)
  })
})
