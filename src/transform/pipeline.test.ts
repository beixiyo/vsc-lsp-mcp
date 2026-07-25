import { beforeEach, describe, expect, it, vi } from 'vitest'

const get = vi.fn()
let outputFormat = 'json'
let hoverExcludePatterns: string[] | undefined

vi.mock('vscode', () => ({
  SymbolKind: {
    Module: 1,
    Function: 11,
    Variable: 12,
    1: 'Module',
    11: 'Function',
    12: 'Variable',
  },
  MarkdownString: class {
    constructor(public value: string) {}
  },
  workspace: {
    getConfiguration: () => ({ get }),
  },
}))

describe('transformService result limits', () => {
  beforeEach(() => {
    get.mockImplementation((key: string, fallback: unknown) => {
      if (key === 'maxResults')
        return 2
      if (key === 'outputFormat')
        return outputFormat
      if (key === 'hover.excludePatterns')
        return hoverExcludePatterns ?? fallback
      return fallback
    })
  })

  beforeEach(() => {
    outputFormat = 'json'
    hoverExcludePatterns = undefined
  })

  it('limits document symbols by recursive node count', async () => {
    const { TransformService } = await import('./pipeline')
    const service = new TransformService()
    const range = {
      start: { line: 0, character: 0 },
      end: { line: 0, character: 1 },
    }
    const output = service.formatDocumentSymbols([{
      name: 'root',
      detail: '',
      kind: 1,
      range,
      selectionRange: range,
      children: [
        { name: 'first', detail: '', kind: 12, range, selectionRange: range, children: [] },
        { name: 'second', detail: '', kind: 12, range, selectionRange: range, children: [] },
      ],
    }] as never)

    expect(JSON.parse(output)).toEqual({
      items: [{
        name: 'root',
        kind: 'Module',
        range: '1:1-1:2',
        namePosition: '1:1',
        children: [{
          name: 'first',
          kind: 'Variable',
          range: '1:1-1:2',
          namePosition: '1:1',
        }],
      }],
      truncated: { shown: 2, total: 3 },
    })
  })

  it('keeps signature documentation and parameters in Markdown output', async () => {
    outputFormat = 'markdown'
    const { TransformService } = await import('./pipeline')
    const service = new TransformService()
    const output = service.formatSignatureHelp([{
      activeSignature: 0,
      activeParameter: 0,
      signatures: [{
        label: 'call(value: string)',
        documentation: 'Call documentation',
        parameters: [{ label: 'value', documentation: 'Value documentation' }],
      }],
    }] as never)

    expect(output).toContain('Call documentation')
    expect(output).toContain('Value documentation')
    expect(output).toContain('active parameter: 1')
  })

  it('excludes complete hover results matching default patterns', async () => {
    const { MarkdownString } = await import('vscode')
    const { TransformService } = await import('./pipeline')
    const service = new TransformService()
    const output = service.formatHover([
      {
        contents: [new MarkdownString('翻译 `createEngine`')],
      },
      {
        contents: [
          new MarkdownString('```typescript\nfunction createEngine(): void\n```'),
          new MarkdownString('Create an engine'),
        ],
      },
      {
        contents: [new MarkdownString('[Comment Translate] controls')],
      },
    ] as never)

    expect(JSON.parse(output)).toEqual({
      items: ['```typescript\nfunction createEngine(): void\n```\n\nCreate an engine'],
    })

    outputFormat = 'markdown'
    const markdownOutput = service.formatHover([
      {
        contents: [new MarkdownString('翻译 `createEngine`')],
      },
      {
        contents: [new MarkdownString('Create an engine')],
      },
    ] as never)

    expect(markdownOutput).toBe('## Hover\n\nCreate an engine')
  })

  it('ignores invalid hover exclusion patterns', async () => {
    hoverExcludePatterns = ['[']
    const { MarkdownString } = await import('vscode')
    const { TransformService } = await import('./pipeline')
    const service = new TransformService()
    const output = service.formatHover([{
      contents: [new MarkdownString('Hover documentation')],
    }] as never)

    expect(JSON.parse(output)).toEqual({
      items: ['Hover documentation'],
    })
  })
})
