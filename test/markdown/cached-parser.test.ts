import { expect, it } from 'vitest'
import { createOnigurumaEngine } from '@shikijs/engine-oniguruma'
import type { MDCNode } from '../../src/types'
import { createShikiHighlighter } from '../../src/runtime/highlighter/shiki'
import { rehypeHighlight } from '../../src/runtime/highlighter/rehype'
import { parseMarkdown } from '../../src/runtime/parser'
import { createCachedParser } from '../../src/runtime/parser/cached'

function parseFull(md: string) {
  return parseMarkdown(md, { keepPosition: true, highlight: false })
}

function sourceSlices(md: string, nodes: MDCNode[]): string[] {
  return nodes.flatMap((node) => {
    const { start, end } = node.position!
    const source = md.slice(start, end)
    return node.type === 'element' ? [source, ...sourceSlices(md, node.children)] : [source]
  })
}

it('offsets nested blocks and inline nodes when the first excerpt marker is appended', async () => {
  const parse = createCachedParser({ highlight: false })
  await parse('Intro\n\n> A')
  const md = 'Intro\n\n> A **bold**\n\n<!--more-->\n\nBody'
  const { body, excerpt } = (await parse(md))!
  const full = await parseFull(md)

  expect(body).toStrictEqual(full.body)
  expect(excerpt).toStrictEqual(full.excerpt)
  expect(sourceSlices(md, excerpt!.children.slice(1))).toEqual(['> A **bold**', 'A **bold**', 'A ', '**bold**', 'bold'])
})

it('offsets nested and top-level comments', async () => {
  const parse = createCachedParser({ keepComments: true, highlight: false })
  await parse('Intro\n\n> <!-- nested -->')
  const md = 'Intro\n\n> <!-- nested -->\n\n<!-- top -->'
  const { body } = (await parse(md))!

  expect(sourceSlices(md, body.children.slice(1))).toEqual(['> <!-- nested -->', '<!-- nested -->', '<!-- top -->'])
})

it('returns the same parse result for identical input', async () => {
  const parse = createCachedParser({ highlight: false })
  const md = 'Intro\n\n<!--more-->\n\nBody\n\nTail'
  const first = await parse(md)

  expect(await parse(md)).toBe(first)
})

it.each([
  'Intro\n\n<!--more-->\n\nBody',
  'Intro\n\n<!--more-->\n\nBody\n\nTail',
  '<!--more-->\n\nBody\n\nTail',
])('preserves the first excerpt of %j across appends and a second marker', async (md) => {
  const parse = createCachedParser({ highlight: false })
  const { excerpt } = (await parse(md))!

  const extended = md + ' text'
  expect((await parse(extended))?.excerpt).toBe(excerpt)

  const second = extended + '\n\n<!--more-->\n\nEnd'
  const result = (await parse(second))!
  expect(result.excerpt).toBe(excerpt)
  expect(result.excerpt).toStrictEqual((await parseFull(second)).excerpt)
})

it.each(['', ' '])('resolves an appended link definition with %j before the excerpt marker', async (space) => {
  const parse = createCachedParser({ highlight: false })
  const initial = `A\n\n[hello][x]\n\n${space}<!--more-->`
  await parse(initial)
  const md = initial + '\n\n[x]: /there'
  const { body, excerpt } = (await parse(md))!
  const full = await parseFull(md)

  expect(body).toStrictEqual(full.body)
  expect(excerpt).toStrictEqual(full.excerpt)
  expect(excerpt?.children.slice(0, 2)).toMatchObject([
    { children: [{ value: 'A' }] },
    { children: [{ tag: 'a', props: { href: '/there' }, children: [{ value: 'hello' }] }] },
  ])
})

it('replaces the excerpt on a different input and clears it on truncation', async () => {
  const parse = createCachedParser({ highlight: false })
  await parse('Old\n\n<!--more-->\n\nBody')
  const md = 'New\n\n<!--more-->\n\nBody'

  expect((await parse(md))?.excerpt).toStrictEqual((await parseFull(md)).excerpt)
  expect((await parse('New'))!.excerpt).toBeUndefined()
})

it.each([false, true])('matches a full parse while an unclosed marker is completed (keepComments: %j)', async (keepComments) => {
  const parse = createCachedParser({ keepComments, highlight: false })
  for (const md of [
    'A\n\nB\n\n<!--more',
    'A\n\nB\n\n<!--more details-->',
    'A\n\nB\n\n<!--more details-->\n\nTail',
    'A\n\nB\n\n<!--more details-->\n\nTail\n\n<!--more-->\n\nEnd',
  ]) {
    const { body, excerpt } = (await parse(md))!
    const full = await parseMarkdown(md, { keepComments, keepPosition: true, highlight: false })

    expect(body).toStrictEqual(full.body)
    expect(excerpt).toStrictEqual(full.excerpt)
  }
})

it.each([false, true])('matches a full parse when the marker is the last block (keepComments: %j)', async (keepComments) => {
  const parse = createCachedParser({ keepComments, highlight: false })
  for (const md of [
    'A\n\nB\n\n<!--more',
    'A\n\nB\n\n<!--more-->',
    'A\n\nB\n\n<!--more-->\n\nTail',
    'A\n\nB\n\n<!--more-->\n\nTail\n\n<!--more-->',
    'A\n\nB\n\n<!--more-->\n\nTail\n\n<!--more-->\n\nEnd',
  ]) {
    const { body, excerpt } = (await parse(md))!
    const full = await parseMarkdown(md, { keepComments, keepPosition: true, highlight: false })

    expect(body).toStrictEqual(full.body)
    expect(excerpt).toStrictEqual(full.excerpt)
  }
})

it('offsets a highlighted code block with a positionless style node', async () => {
  const highlight = {
    theme: 'github-light',
    highlighter: createShikiHighlighter({
      langs: [import('@shikijs/langs/typescript')],
      themes: [import('@shikijs/themes/github-light')],
      options: {},
      getMdcConfigs: async () => [],
      engine: createOnigurumaEngine(import('shiki/wasm')),
    }),
  }
  const rehype = { plugins: { highlight: { instance: rehypeHighlight } } }
  const parse = createCachedParser({ highlight, rehype })
  await parse('Intro\n\n> A')
  const md = 'Intro\n\n> A\n\n```ts\nconst a = 1\n```\n\n<!--more-->\n\nBody'
  const { body, excerpt } = (await parse(md))!
  const full = await parseMarkdown(md, { keepPosition: true, highlight, rehype })

  expect(body).toStrictEqual(full.body)
  expect(excerpt).toStrictEqual(full.excerpt)
  expect(excerpt!.children.at(-1)).toMatchObject({ tag: 'style' })
  expect(excerpt!.children.at(-1)!.position).toBeUndefined()
  expect(sourceSlices(md, [excerpt!.children[1]!])).toEqual(['> A', 'A', 'A'])
})
