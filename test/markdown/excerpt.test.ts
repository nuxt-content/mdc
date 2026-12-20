import { expect, it, vi } from 'vitest'
import type { Element, Root } from 'hast'
import type { MDCRoot } from '../../src/types'
import { rehypeHighlight } from '../../src/runtime/highlighter/rehype'
import { createShikiHighlighter } from '../../src/runtime/highlighter/shiki'
import { createMarkdownParser } from '../../src/runtime/parser'
import { createCachedParser } from '../../src/runtime/parser/cached'
import { parseMarkdown } from '../utils/parser'

const md = `
# Foo

Bar

<!-- more -->

Baz
`.trim()

it('Excerpt', async () => {
  const { excerpt } = await parseMarkdown(md)

  expect(excerpt).toHaveProperty('type', 'root')
  expect(excerpt).toHaveProperty('children[0].tag', 'h1')
  expect(excerpt).toHaveProperty('children[1].tag', 'p')
  expect(excerpt).toHaveProperty('children[1].children[0].value', 'Bar')
})

const codeBlock = '```ts\nconst a = 1\n```'
const inlineCode = '`const a = 1`{lang="ts"}'
const nestedCode = '> ```ts\n> const a = 1\n> ```'
const rawStyle = '<style>.outside{color:orange}</style>'
const marker = '\n\n<!--more-->\n\n'
const textBlock = '```text\nfoo\n```'

const highlight = {
  theme: { default: 'github-light', dark: 'github-dark' },
  highlighter: createShikiHighlighter({
    langs: [import('@shikijs/langs/typescript')],
    themes: [import('@shikijs/themes/github-light'), import('@shikijs/themes/github-dark')],
  }),
}

const parserOptions = (instance = rehypeHighlight) => ({ highlight, rehype: { plugins: { highlight: { instance } } } })
const parseHighlighted = await createMarkdownParser(parserOptions())
const styles = (root?: MDCRoot) => root?.children.filter(node => node.type === 'element' && node.tag === 'style')

async function parseWithPost(change: (tree: Root, style: Element) => void) {
  const post = () => (tree: Root) => change(tree, tree.children.at(-1) as Element)
  const parse = await createMarkdownParser({ ...parserOptions(), configs: [{ unified: { post: p => p.use(post) } }] })
  return parse(codeBlock + marker + 'Body')
}

it.each([
  codeBlock, nestedCode, '- ```ts\n  const a = 1\n  ```', `- ${inlineCode}`,
  `::card\n${codeBlock}\n::`, `::card\n#slot\n${codeBlock}\n::`,
  inlineCode, `Intro\n\n${inlineCode}`, '```text {1}\nfoo\n```',
  '<code language="">foo</code>', '<code highlights="1">foo</code>',
  '<pre><code language="ts">foo</code></pre>', '<pre highlights="0">foo</pre>',
  '<pre highlights="bad">foo</pre>', '<pre highlights=",1"><code>foo</code></pre>',
  '<pre language="ts" :language="lang"><code>const a = 1</code></pre>',
])('includes the generated style once for %j', async (source) => {
  const { body, excerpt } = await parseHighlighted(source + marker + 'Body')
  expect(styles(body)).toHaveLength(1)
  expect(styles(excerpt)).toEqual(styles(body))
  for (const theme of ['--shiki-default', '--shiki-dark']) {
    expect(styles(excerpt)?.[0]).toHaveProperty('children[0].value', expect.stringContaining(theme))
  }
  expect(JSON.stringify({ body, excerpt })).not.toContain('__mdcHighlight')
})

it.each([
  '`foo`', textBlock, '```\nfoo\n```', '<pre highlights="">foo</pre>', '<div language="ts">foo</div>',
  '<template><pre language="ts">foo</pre></template>', '<pre __mdcHighlightRuns="1" data-mdc-highlight-runs="1">foo</pre>',
])('omits later styles for unhighlighted %j', async (source) => {
  const { body, excerpt } = await parseHighlighted(source + marker + codeBlock)
  expect(styles(body)).toHaveLength(1)
  expect(styles(excerpt)).toHaveLength(0)
})

it('ignores raw attributes that resemble internal style markers', async () => {
  const spoof = '<style __mdcHighlightStyleRun="1" data-mdc-highlight-style-run="1">.other{}</style>'
  const { body, excerpt } = await parseHighlighted(inlineCode + marker + spoof)
  expect(styles(body)).toHaveLength(2)
  expect(styles(excerpt)).toEqual([body.children.at(-1)])
})

it.each(['footer', 'style', 'copy pre', 'clone tree'])('keeps the generated style after a plugin edit (%s)', async (edit) => {
  const { body, excerpt } = await parseWithPost((tree) => {
    if (edit === 'copy pre') tree.children[0] = { ...tree.children[0]! }
    else if (edit === 'clone tree') tree.children = structuredClone(tree.children)
    else tree.children.push({ type: 'element', tagName: edit, properties: {}, children: [] })
  })
  expect(styles(excerpt)).toEqual([styles(body)?.[0]])
})

it.each(['deep clone', 'different CSS', 'new properties'])('prefers the original style over a copy (%s)', async (edit) => {
  const { body, excerpt } = await parseWithPost(({ children }, style) => {
    style.properties = { ...style.properties, nonce: 'demo' }
    if (edit === 'different CSS') children.push({ ...style, children: [{ type: 'text', value: '.other{}' }] })
    else if (edit === 'new properties') children.splice(-1, 0, { ...style, properties: { media: 'print' } })
    else {
      const copy = structuredClone(style)
      delete copy.properties.nonce
      children.push(copy)
    }
  })
  expect(styles(body)).toHaveLength(2)
  expect(styles(excerpt)).toMatchObject([{ props: { nonce: 'demo' } }])
  expect(styles(excerpt)?.[0]).toHaveProperty('children[0].value', expect.stringContaining('--shiki-default'))
})

it.each(['move', 'original first', 'equivalent', 'print', 'different CSS'])('handles styles already before the marker (%s)', async (edit) => {
  const { body, excerpt } = await parseWithPost(({ children }, style) => {
    style.properties = { nonce: 'demo', className: ['code'] }
    const copy = structuredClone(style)
    copy.properties = { className: ['code'], nonce: 'demo' }
    copy.children.push({ type: 'text', value: '' })
    if (edit === 'print') copy.properties.media = 'print'
    if (edit === 'different CSS') copy.children = [{ type: 'text', value: '.other{}' }]
    if (edit === 'move') children.pop()
    if (edit === 'original first') children.splice(-1, 1, { ...style, properties: { media: 'print' } })
    children.unshift(edit === 'move' || edit === 'original first' ? style : copy)
  })
  expect(styles(body)).toHaveLength(edit === 'move' ? 1 : 2)
  const distinct = edit === 'print' || edit === 'different CSS'
  expect(styles(excerpt)).toEqual(distinct ? styles(body) : styles(body)?.slice(0, 1))
})

it.each(['before', 'after'])('keeps a raw style only before the marker when highlighting is off (style %s)', async (position) => {
  const source = position === 'before' ? codeBlock + '\n\n' + rawStyle + marker : codeBlock + marker + rawStyle
  const { body, excerpt } = await parseMarkdown(source, { highlight: false })
  expect(styles(body)).toHaveLength(1)
  expect(styles(excerpt)).toEqual(position === 'before' ? styles(body) : [])
})

it('preserves the first cached excerpt across appends', async () => {
  const parse = createCachedParser({ highlight: false })
  const start = inlineCode + marker + 'Body\n\n' + rawStyle
  const next = start + '\n\nTail'
  for (const source of [start, next, next + marker + 'Last']) {
    const result = await parse(source)
    expect(result?.excerpt?.children).toMatchObject([{ tag: 'p', children: [{ tag: 'code' }] }])
  }
})

async function freshHighlighter() {
  vi.resetModules()
  return (await import('../../src/runtime/highlighter/rehype')).rehypeHighlight
}

it.each([false, true])('selects each run in order across plugins (separate modules: %j)', async (separate) => {
  const first = separate ? await freshHighlighter() : rehypeHighlight
  const second = separate ? await freshHighlighter() : rehypeHighlight
  if (separate) expect(first).not.toBe(second)
  const swap = () => (tree: Root) => {
    for (const node of tree.children) {
      if (node.type !== 'element' || node.tagName !== 'pre') continue
      node.properties.language = node.properties.language === 'ts' ? 'text' : 'ts'
    }
  }
  const copyFirst = () => (tree: Root) => {
    tree.children.push({ ...tree.children.at(-2)! })
  }
  const parse = await createMarkdownParser({
    ...parserOptions(first),
    configs: [{ unified: { post: p => p.use(swap).use(() => second({ ...highlight, theme: 'github-light' })).use(copyFirst) } }],
  })
  for (const [source, indices] of [
    [codeBlock + marker + textBlock, [0]], [textBlock + marker + codeBlock, [1]],
    [codeBlock + '\n\n' + textBlock + marker, [0, 1]],
  ] as const) {
    const { body, excerpt } = await parse(source)
    expect(styles(body)).toHaveLength(3)
    expect(styles(excerpt)).toEqual(indices.map(i => styles(body)?.[i]))
  }
})
