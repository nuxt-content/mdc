import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { $fetch, clearServerLogs, fetch, getServerLogs, setup } from '@nuxt/test-utils'
import type { MDCParserResult } from '../src/types'

describe('highlighting without an API route', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/no-api-route', import.meta.url)),
    server: true,
  })

  it('renders highlighted MDC on the server without routing a highlight request', async () => {
    clearServerLogs()
    const html = await $fetch<string>('/')
    const markup = html.split('<div id="teleports"')[0]!

    const logs = getServerLogs().join('\n')
    expect(logs).not.toContain('/api/_mdc/highlight')
    expect(logs).not.toContain('NUXT_E1001')
    expect(markup).toMatch(/<span[^>]*style="--shiki-/)
    expect(markup).toMatch(/<style>[^<]*--shiki-/)
  })

  it('highlights code in the auto-imported Nitro parser', async () => {
    clearServerLogs()
    const { body } = await $fetch<MDCParserResult>('/api/markdown')
    expect(getServerLogs().join('\n')).not.toContain('/api/_mdc/highlight')

    expect(body.children[0]).toMatchObject({
      tag: 'pre',
      props: { className: expect.stringContaining('shiki') },
    })
    expect(body.children[1]).toMatchObject({
      tag: 'style',
      children: [{ value: expect.stringContaining('--shiki-') }],
    })
  })

  it('does not register the highlight API route', async () => {
    const response = await fetch('/api/_mdc/highlight')
    expect(response.status).toBe(404)
  })
})
