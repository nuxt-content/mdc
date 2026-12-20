import type { Root, Element } from 'hast'
import { visit } from 'unist-util-visit'
import { toString } from 'hast-util-to-string'
import type { RehypeHighlightOption } from '@nuxtjs/mdc'

type HighlightElementData = Element['data'] & {
  __mdcHighlightRuns?: number[]
  __mdcHighlightStyleRun?: number
}

// Separately bundled highlighters must share both run IDs and style identities.
const highlightStateKey = Symbol.for('mdc:highlightState')
if (!Object.hasOwn(globalThis, highlightStateKey)) {
  Object.defineProperty(globalThis, highlightStateKey, {
    value: { nextRunId: 0, originalStyles: new WeakSet<object>() },
    configurable: true,
  })
}
const highlightState: { nextRunId: number, originalStyles: WeakSet<object> } = Reflect.get(globalThis, highlightStateKey)

export default rehypeHighlight

export function rehypeHighlight(opts: RehypeHighlightOption) {
  const options = opts

  return async (tree: Root) => {
    const tasks: Promise<Element>[] = []
    const styles: string[] = []
    visit(
      tree,
      (_node: any) => {
        const node = _node as Element
        if (!['pre', 'code'].includes(node.tagName)) {
          return false
        }

        const hasHighlightableLanguage = node.properties?.language !== undefined && node.properties?.language !== 'text'
        const hasHighlightableLines = Boolean(node.properties?.highlights)
        return hasHighlightableLanguage || hasHighlightableLines
      },
      (node) => {
        const _node = node as Element
        const highlights = typeof _node.properties!.highlights === 'string'
          ? _node.properties!.highlights.split(/[,\s]+/).map(Number)
          : (Array.isArray(_node.properties!.highlights) ? _node.properties!.highlights.map(Number) : [])

        const task = options.highlighter!(
          toString(node as any),
          _node.properties!.language as string,
          options.theme!,
          {
            highlights: highlights.filter(Boolean),
            meta: _node.properties.meta as string,
          },
        )
          .then(({ tree, className, style, inlineStyle }) => {
            // @ts-expect-error className type is string[] on hast new version
            _node.properties!.className = ((_node.properties!.className || '') + ' ' + className).trim()
            _node.properties!.style = ((_node.properties!.style || '') + ' ' + inlineStyle).trim()

            if ((_node.children[0] as Element)?.tagName === 'code') {
              (_node.children[0] as Element).children = tree
            }
            else {
              _node.children = (tree[0] as any).children || tree
            }

            if (style)
              styles.push(style)
            return _node
          })

        tasks.push(task)
      },
    )

    if (tasks.length) {
      const runId = ++highlightState.nextRunId
      for (const node of await Promise.all(tasks)) {
        const data: HighlightElementData = { ...node.data }
        data.__mdcHighlightRuns = [...(data.__mdcHighlightRuns ?? []), runId]
        node.data = data
      }

      const data: HighlightElementData = { __mdcHighlightStyleRun: runId }
      const styleNode: Element = {
        type: 'element',
        tagName: 'style',
        children: [{ type: 'text', value: cleanCSS(styles.join('')) }],
        properties: {},
        data,
      }
      highlightState.originalStyles.add(styleNode)
      tree.children.push(styleNode)
    }
  }
}

const cleanCSS = (css: string) => {
  const styles = css
    .split('}')
    .filter(s => Boolean(s.trim()))
    .map(s => s
      .trim()
      .replace(/: /g, ':')
      .replace(/ \{/g, '{')
      .replace(/,\s+/g, ',')
      .replace(/;$/, '') + '}')

  return Array
    .from(new Set(styles))
    .join('')
}
