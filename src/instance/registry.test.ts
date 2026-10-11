import type { InstanceRecord } from './registry'
import * as fs from 'node:fs/promises'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { writeBrokerState } from '../broker/state'
import { getInstancesDir, listInstances, publicInstance, writeInstance } from './registry'

// 保留真实文件系统，仅在失败场景注入一次系统调用错误
vi.mock('node:fs/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:fs/promises')>(),
}))

const temporaryRoots: string[] = []

afterEach(async () => {
  vi.restoreAllMocks()
  await Promise.all(temporaryRoots.splice(0).map(path => rm(path, { force: true, recursive: true })))
})

describe('instance registry', () => {
  it('atomically stores active instances without exposing routing secrets', async () => {
    const root = await temporaryRoot()
    const record = fixture({ updatedAt: 1000 })
    await writeInstance(record, root)

    const instances = await listInstances(root, 2000)
    expect(instances).toEqual([record])
    expect(publicInstance(record)).not.toHaveProperty('token')
    expect(publicInstance(record)).not.toHaveProperty('endpoint')
  })

  it('removes expired instance records', async () => {
    const root = await temporaryRoot()
    await writeInstance(fixture({ updatedAt: 1000 }), root)

    expect(await listInstances(root, 20_000)).toEqual([])
    expect(await readdir(getInstancesDir(root))).toEqual([])
  })

  it('preserves a live record on a transient read error and discovers it on the next scan', async () => {
    const root = await temporaryRoot()
    const record = fixture({ updatedAt: 1000 })
    await writeInstance(record, root)
    const read = vi.spyOn(fs, 'readFile').mockRejectedValueOnce(new Error('EPERM: temporary sharing violation'))

    expect(await listInstances(root, 2000)).toEqual([])
    read.mockRestore()
    expect(await listInstances(root, 2000)).toEqual([record])
  })

  it('skips unparseable JSON without deleting the file and accepts the next valid heartbeat', async () => {
    const root = await temporaryRoot()
    const record = fixture({ updatedAt: 1000 })
    await writeInstance(record, root)
    const directory = getInstancesDir(root)
    const [name] = await readdir(directory)
    const path = join(directory, name)
    await writeFile(path, '{')

    expect(await listInstances(root, 2000)).toEqual([])
    expect(await readFile(path, 'utf8')).toBe('{')
    await writeInstance(record, root)
    expect(await listInstances(root, 2000)).toEqual([record])
  })

  it.each(['instance', 'broker'] as const)('cleans a failed %s atomic replacement while preserving the previous record and error', async (kind) => {
    const root = await temporaryRoot()
    const store = (updatedAt: number) =>
      kind === 'instance'
        ? writeInstance(fixture({ updatedAt }), root)
        : writeBrokerState({ pid: process.pid, port: 9527, protocolVersion: 1, updatedAt }, root)
    await store(1000)
    const directory = kind === 'instance' ? getInstancesDir(root) : root
    const [name] = (await readdir(directory)).filter(name => name.endsWith('.json'))
    const path = join(directory, name)
    const previous = await readFile(path, 'utf8')
    const error = new Error('EPERM: replacement failed')
    vi.spyOn(fs, 'rename').mockRejectedValueOnce(error)

    await expect(store(2000)).rejects.toBe(error)
    expect((await readdir(directory)).filter(name => name.endsWith('.tmp'))).toEqual([])
    expect(await readFile(path, 'utf8')).toBe(previous)
  })
})

async function temporaryRoot(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'vsc-lsp-mcp-registry-'))
  temporaryRoots.push(root)
  return root
}

function fixture(overrides: Partial<InstanceRecord> = {}): InstanceRecord {
  return {
    instanceId: 'project:1:a',
    projectId: 'project',
    pid: 1,
    label: 'project',
    roots: ['/code/project'],
    schemes: ['file'],
    locale: 'en',
    endpoint: 'http://127.0.0.1:1234',
    token: 'secret',
    updatedAt: Date.now(),
    ...overrides,
  }
}
