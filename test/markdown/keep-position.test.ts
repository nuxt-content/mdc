import { expect, it } from 'vitest'
import type { MDCRoot, Root } from '../../src/types'
import { createMarkdownParser, parseMarkdown } from '../../src/runtime/parser'
import { compileHast } from '../../src/runtime/parser/compiler'

it('keeps positions for a heading at offset zero and the following paragraph', async () => {
  const { body } = await parseMarkdown('# Hello\n\nWorld', { keepPosition: true, highlight: false })

  expect(body.children).toMatchObject([
    { tag: 'h1', position: { start: 0, end: 7 } },
    { tag: 'p', position: { start: 9, end: 14 } },
  ])
})

it('keeps positions for a paragraph and its text at offset zero', async () => {
  const parse = await createMarkdownParser({ keepPosition: true, highlight: false })
  const { body } = await parse('Hello\n\nWorld')

  expect(body.children[0]).toMatchObject({
    tag: 'p',
    position: { start: 0, end: 5 },
    children: [{ type: 'text', position: { start: 0, end: 5 } }],
  })
})

it('keeps the position of a comment at offset zero', async () => {
  const { body } = await parseMarkdown('<!-- note -->\n\nHello', { keepComments: true, keepPosition: true, highlight: false })

  expect(body.children[0]).toMatchObject({ type: 'comment', position: { start: 0, end: 13 } })
})

it.each([{}, { keepPosition: false }])('omits positions on comments, elements and text with options %o', async (options) => {
  const { body } = await parseMarkdown('<!-- note -->\n\nHello', { ...options, keepComments: true, highlight: false })

  expect(body.children).toMatchObject([
    { type: 'comment' },
    { type: 'element', tag: 'p', children: [{ type: 'text' }] },
  ])
  expect(body.children[0]).not.toHaveProperty('position')
  expect(body.children[1]).not.toHaveProperty('position')
  expect(body.children[1]).not.toHaveProperty('children[0].position')
})

function compilePosition(start: number | undefined, end: number | undefined) {
  const processor = {} as { Compiler: (tree: Root) => { body: MDCRoot } }
  compileHast.call(processor, { keepPosition: true })
  const { body } = processor.Compiler({
    type: 'root',
    children: [{
      type: 'element',
      tagName: 'hr',
      properties: {},
      children: [],
      position: {
        start: { line: 1, column: 1, offset: start },
        end: { line: 1, column: 1, offset: end },
      },
    }],
  })
  return body.children[0]!.position
}

it('keeps a zero-length position at offset zero', () => {
  expect(compilePosition(0, 0)).toEqual({ start: 0, end: 0 })
})

it.each([
  [0, -1],
  [-1, 3],
  [5, 2],
  [0.5, 2],
  [0, 2.5],
  [Number.NaN, 2],
  [1, Number.NaN],
  [Infinity, 2],
  [0, Infinity],
  [undefined, 2],
  [0, undefined],
])('rejects invalid offsets [%s, %s]', (start, end) => {
  expect(compilePosition(start, end)).toBeUndefined()
})
