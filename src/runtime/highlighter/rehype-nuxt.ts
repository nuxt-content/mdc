import type { Highlighter, HighlightResult, RehypeHighlightOption } from '@nuxtjs/mdc'
import { rehypeHighlight as rehypeHighlightUniversal } from './rehype'
import { useRuntimeConfig } from '#imports'

declare const __NUXT_ASYNC_CONTEXT__: boolean

const storageKey = 'mdc-shiki-highlighter'

// Only the Nuxt app defines this flag. Nitro has its own runtime config.
const needsVueContext = import.meta.server && typeof __NUXT_ASYNC_CONTEXT__ !== 'undefined' && !__NUXT_ASYNC_CONTEXT__

function getRuntimeHighlight() {
  try {
    // After the parser awaits, the SSR Nuxt instance is only available with asyncContext enabled.
    if (needsVueContext) return
    return useRuntimeConfig()?.public?.mdc?.highlight
  }
  catch {
    return undefined
  }
}

function isHighlightResult(res?: HighlightResult): res is HighlightResult {
  return Array.isArray(res?.tree)
}

function plainText(code: string): HighlightResult {
  return { tree: [{ type: 'text', value: code }], className: '', style: '', inlineStyle: '' }
}

const highlightLocally: Highlighter = async (code, lang, theme, options) => {
  try {
    const { default: highlighter } = await import('#mdc-highlighter')
    const result = await highlighter(code, lang, theme, options)
    if (isHighlightResult(result)) return result
  }
  catch {
    // Preserve the source if the highlighter fails to load or run.
  }
  return plainText(code)
}

function prefersBrowserHighlighter() {
  try {
    return window.sessionStorage.getItem(storageKey) === 'browser'
  }
  catch {
    return false
  }
}

function createHighlighter(opts: RehypeHighlightOption): Highlighter {
  return async (code, lang, theme, options) => {
    const highlight = getRuntimeHighlight()
    if (highlight === false) return plainText(code)
    if (opts.noApiRoute === true || highlight?.noApiRoute === true || (import.meta.client && prefersBrowserHighlighter())) {
      return highlightLocally(code, lang, theme, options)
    }

    try {
      const result = await $fetch<HighlightResult | undefined>('/api/_mdc/highlight', {
        params: {
          code,
          lang,
          theme: JSON.stringify(theme),
          options: JSON.stringify(options),
        },
      })
      if (isHighlightResult(result)) return result
    }
    catch (e: any) {
      if (!(e?.response?.status > 399)) return plainText(code)
    }

    if (import.meta.client) {
      try {
        window.sessionStorage.setItem(storageKey, 'browser')
      }
      catch {
        // Storage may be unavailable in private browsing.
      }
      return highlightLocally(code, lang, theme, options)
    }

    return plainText(code)
  }
}

export default rehypeHighlight

export function rehypeHighlight(opts: Partial<RehypeHighlightOption> = {}) {
  const options = { theme: {}, ...opts }

  if (typeof options.highlighter !== 'function') {
    options.highlighter = createHighlighter(opts)
  }

  return rehypeHighlightUniversal(options)
}
