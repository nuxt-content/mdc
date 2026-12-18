import type { MDCNode, MDCParseOptions, MDCParserResult, MDCRoot } from '@nuxtjs/mdc'

function offsetNode(node: MDCNode, offset: number): MDCNode {
  const shifted = { ...node }
  if (shifted.position) {
    shifted.position = {
      start: shifted.position.start + offset,
      end: shifted.position.end + offset,
    }
  }
  if (shifted.type === 'element' && Array.isArray(shifted.children)) {
    shifted.children = shifted.children.map(child => offsetNode(child, offset))
  }
  return shifted
}

export function createCachedParser(parserOptions: MDCParseOptions) {
  // Create a processor with the necessary plugins
  let processor: import('unified').Processor<undefined, undefined, undefined, undefined, undefined> | undefined

  let lastValue = ''
  let lastParse: MDCParserResult | undefined

  return async function parse(value: string) {
    if (lastParse && value === lastValue) {
      return lastParse
    }

    if (!processor) {
      processor = await import('@nuxtjs/mdc/runtime').then(m => m.createParseProcessor({
        ...parserOptions,
        keepPosition: true,
      }))
    }

    if (!value.startsWith(lastValue)) {
      lastValue = ''
      lastParse = undefined
    }

    // Reparse the last block since appended text may extend it.
    const previous = lastParse
    const startOffset = previous?.body.children.at(-2)?.position?.end ?? 0
    const processorResult = await processor!.process({ value: value.slice(startOffset) })
    const result = processorResult?.result as MDCParserResult
    if (result) {
      if (previous && startOffset > 0) {
        const prefix = previous.body.children.slice(0, -1)
        const merge = (root: MDCRoot): MDCRoot => ({
          type: 'root',
          children: [...prefix, ...root.children.map(child => offsetNode(child, startOffset))],
        })
        const excerptInTail = previous.excerpt?.children.some(child => (child.position?.end ?? 0) > startOffset) ?? false
        lastParse = {
          ...result,
          body: merge(result.body),
          excerpt: result.excerpt && (!previous.excerpt || excerptInTail) ? merge(result.excerpt) : previous.excerpt,
        }
      }
      else {
        lastParse = result
      }
      lastValue = value

      return lastParse
    }
  }
}
