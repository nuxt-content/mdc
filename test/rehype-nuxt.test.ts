import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkerGlobalState } from 'vitest'
import type { Highlighter, RehypeHighlightOption } from '../src/types'
import { rehypeHighlight as universal } from '../src/runtime/highlighter/rehype'
import rehypeHighlight from '../src/runtime/highlighter/rehype-nuxt'

const { useRuntimeConfig, local } = vi.hoisted(() => ({
  useRuntimeConfig: vi.fn(),
  local: vi.fn(),
}))
vi.mock('#imports', () => ({ useRuntimeConfig }))
vi.mock('#mdc-highlighter', () => ({ default: local }))
vi.mock('../src/runtime/highlighter/rehype', () => ({ rehypeHighlight: vi.fn() }))

const fetch = vi.fn()
const code = 'const answer = 42'
const plain = { tree: [{ type: 'text', value: code }], className: '', style: '', inlineStyle: '' }
const highlighted = { ...plain, className: 'shiki' }
const args: Parameters<Highlighter> = [code, 'js', 'github-light', { highlights: [1] }]

function highlight(opts: RehypeHighlightOption = {}, plugin = rehypeHighlight) {
  plugin(opts)
  const options = vi.mocked(universal).mock.lastCall![0]
  return options.highlighter!(...args)
}

// Vitest gives each module its own import.meta. Set the flags only while loading the plugin.
// This relies on Vitest's internal __vitest_worker__.metaDefines field.
async function loadPlugin(meta: Record<string, boolean>) {
  const { __vitest_worker__: worker } = globalThis as typeof globalThis & { __vitest_worker__: WorkerGlobalState }
  const previous = worker.metaDefines
  try {
    worker.metaDefines = { ...previous, ...meta }
    vi.resetModules()
    return (await import('../src/runtime/highlighter/rehype-nuxt')).default
  }
  finally {
    worker.metaDefines = previous
  }
}

beforeEach(() => {
  vi.stubGlobal('$fetch', fetch.mockResolvedValue(highlighted))
  local.mockResolvedValue(highlighted)
  useRuntimeConfig.mockReturnValue({ public: { mdc: {} } })
})

afterEach(() => {
  vi.resetAllMocks()
  vi.unstubAllGlobals()
})

describe('server', () => {
  it('preserves a custom highlighter', () => {
    const custom = vi.fn()
    rehypeHighlight({ highlighter: custom })

    expect(vi.mocked(universal).mock.lastCall![0].highlighter).toBe(custom)
  })

  it('uses the plugin option after the Nuxt context is lost', async () => {
    useRuntimeConfig.mockImplementation(() => {
      throw new Error('[nuxt] instance unavailable')
    })

    expect(await highlight({ noApiRoute: true })).toBe(highlighted)
    expect(local).toHaveBeenCalledWith(...args)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses the local highlighter when the runtime config disables the route', async () => {
    useRuntimeConfig.mockReturnValue({ public: { mdc: { highlight: { noApiRoute: true } } } })

    expect(await highlight()).toBe(highlighted)
    expect(local).toHaveBeenCalledWith(...args)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('prioritizes disabled highlighting over the plugin option', async () => {
    useRuntimeConfig.mockReturnValue({ public: { mdc: { highlight: false } } })

    expect(await highlight({ noApiRoute: true })).toEqual(plain)
    expect(local).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('uses the highlight route by default', async () => {
    expect(await highlight()).toBe(highlighted)
    expect(fetch).toHaveBeenCalledWith('/api/_mdc/highlight', {
      params: { code, lang: 'js', theme: '"github-light"', options: '{"highlights":[1]}' },
    })
    expect(local).not.toHaveBeenCalled()
  })

  it('keeps using the route without a Nuxt context when noApiRoute is false', async () => {
    useRuntimeConfig.mockImplementation(() => {
      throw new Error('[nuxt] instance unavailable')
    })

    expect(await highlight({ noApiRoute: false })).toBe(highlighted)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(local).not.toHaveBeenCalled()
  })

  it('preserves the code when the local highlighter rejects', async () => {
    local.mockRejectedValue(new Error('highlight failed'))

    expect(await highlight({ noApiRoute: true })).toEqual(plain)
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([{}, { tree: undefined }, { tree: 'invalid' }, '<html>not json</html>'])('preserves the code for an invalid result %o', async (result) => {
    local.mockResolvedValue(result)

    expect(await highlight({ noApiRoute: true })).toEqual(plain)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('server runtime config', () => {
  it('skips the runtime config after an await without asyncContext', async () => {
    vi.stubGlobal('__NUXT_ASYNC_CONTEXT__', false)
    const serverPlugin = await loadPlugin({ server: true })

    expect(await highlight({ noApiRoute: true }, serverPlugin)).toBe(highlighted)
    expect(useRuntimeConfig).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it.each([
    ['with asyncContext', true],
    ['in Nitro', undefined],
  ])('reads the runtime config %s', async (_, asyncContext) => {
    vi.stubGlobal('__NUXT_ASYNC_CONTEXT__', asyncContext)
    useRuntimeConfig.mockReturnValue({ public: { mdc: { highlight: { noApiRoute: true } } } })
    const serverPlugin = await loadPlugin({ server: true })

    expect(await highlight({}, serverPlugin)).toBe(highlighted)
    expect(useRuntimeConfig).toHaveBeenCalledTimes(1)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('client', async () => {
  const clientPlugin = await loadPlugin({ client: true })

  const sessionStorage = { getItem: vi.fn(), setItem: vi.fn() }
  beforeEach(() => {
    vi.stubGlobal('window', { sessionStorage })
  })

  it('highlights locally when the route is disabled', async () => {
    useRuntimeConfig.mockReturnValue({ public: { mdc: { highlight: { noApiRoute: true } } } })

    expect(await highlight({}, clientPlugin)).toBe(highlighted)
    expect(local).toHaveBeenCalledWith(...args)
    expect(fetch).not.toHaveBeenCalled()
  })

  it('respects disabled highlighting even with a cached browser preference', async () => {
    sessionStorage.getItem.mockReturnValue('browser')
    useRuntimeConfig.mockReturnValue({ public: { mdc: { highlight: false } } })

    expect(await highlight({}, clientPlugin)).toEqual(plain)
    expect(local).not.toHaveBeenCalled()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('falls back after a 404 and remembers the preference for later requests', async () => {
    fetch.mockRejectedValueOnce({ response: { status: 404 } })

    expect(await highlight({}, clientPlugin)).toBe(highlighted)
    expect(sessionStorage.setItem).toHaveBeenCalledWith('mdc-shiki-highlighter', 'browser')
    sessionStorage.getItem.mockReturnValue('browser')
    expect(await highlight({}, clientPlugin)).toBe(highlighted)
    expect(local).toHaveBeenCalledTimes(2)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([undefined, '<!DOCTYPE html><html></html>'])('falls back to the browser when the API returns %o (#451)', async (result) => {
    fetch.mockResolvedValueOnce(result)

    expect(await highlight({}, clientPlugin)).toBe(highlighted)
    expect(local).toHaveBeenCalledWith(...args)
    expect(sessionStorage.setItem).toHaveBeenCalledWith('mdc-shiki-highlighter', 'browser')
  })

  it('returns plain text without switching to browser highlighting on a network error', async () => {
    fetch.mockRejectedValueOnce(new TypeError('fetch failed'))

    expect(await highlight({}, clientPlugin)).toEqual(plain)
    expect(local).not.toHaveBeenCalled()
    expect(sessionStorage.setItem).not.toHaveBeenCalled()
  })

  it('still falls back when session storage is blocked', async () => {
    fetch.mockRejectedValueOnce({ response: { status: 404 } })
    const blocked = () => {
      throw new Error('storage disabled')
    }
    sessionStorage.getItem.mockImplementation(blocked)
    sessionStorage.setItem.mockImplementation(blocked)

    expect(await highlight({}, clientPlugin)).toBe(highlighted)
    expect(local).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})
