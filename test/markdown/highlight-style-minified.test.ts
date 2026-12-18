import { expect, it } from 'vitest'
import { parseMarkdown } from '../utils/parser'

const md = '```ts\nconst a = 1\n```\n'

function getStyleCSS(body: any) {
  const style = body.children.find((node: any) => node.tag === 'style')
  return style.children[0].value as string
}

it('emits minified CSS in the highlight style element', async () => {
  const { body } = await parseMarkdown(md)
  const css = getStyleCSS(body)

  expect(css).toContain('html .default .shiki span{color:var(--shiki-default)')
  expect(css).not.toMatch(/\s\{/)
  expect(css).not.toMatch(/: /)
  expect(css).not.toMatch(/;\}/)
  expect(css).not.toMatch(/,\s/)
})

it('emits minified CSS in the highlight style element for multiple themes', async () => {
  const { body } = await parseMarkdown(md, {
    highlight: { theme: { default: 'github-light', dark: 'github-dark' } },
  })
  const css = getStyleCSS(body)

  expect(css).toContain('html .dark .shiki span{color:var(--shiki-dark)')
  expect(css).not.toMatch(/\s\{/)
  expect(css).not.toMatch(/: /)
  expect(css).not.toMatch(/;\}/)
  expect(css).not.toMatch(/,\s/)
})
