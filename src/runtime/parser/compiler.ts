import { toString } from 'hast-util-to-string'
import Slugger from 'github-slugger'
import type { RootContent, Root, MDCElement, MDCNode, MDCParseOptions, MDCRoot, NodePosition } from '@nuxtjs/mdc'
import { nodeTextContent } from '../utils/node'
import { validateProps } from './utils/props'

export function compileHast(this: any, options: MDCParseOptions = {}) {
  // Create new slugger for each Tree to generate
  const slugs = new Slugger()

  function compileRoot(root: Root, highlightStyles?: Map<RootContent, MDCElement>): MDCRoot {
    const children: MDCNode[] = []
    for (const node of root.children) {
      const child = compileToJSON(node, root)
      if (!child) {
        continue
      }
      if (child.type === 'element' && child.tag === 'style' && typeof node.data?.__mdcHighlightStyleRun === 'number') {
        highlightStyles?.set(node, child)
      }
      children.push(child)
    }
    return { type: 'root', children }
  }

  function compileToJSON(node: RootContent, parent: Root | RootContent): MDCNode | null {
    const startOffset = node.position?.start?.offset
    const endOffset = node.position?.end?.offset
    const position: NodePosition | undefined = (
      typeof startOffset === 'number' && typeof endOffset === 'number'
      && Number.isInteger(startOffset) && Number.isInteger(endOffset)
      && startOffset >= 0 && endOffset >= startOffset
    )
      ? { start: startOffset, end: endOffset }
      : undefined

    if (node.type === 'element') {
      // Remove empty paragraphs
      if (node.tagName === 'p' && node.children.every(child => child.type === 'text' && /^\s*$/.test(child.value))) {
        return null
      }

      if (node.tagName === 'li') {
        // unwrap unwanted paragraphs around `<li>` children
        let hasPreviousParagraph = false
        node.children = (node.children)?.flatMap((child) => {
          if (child.type === 'element' && child.tagName === 'p') {
            if (hasPreviousParagraph) {
              // Insert line break before new paragraph
              child.children!.unshift({
                type: 'element',
                tagName: 'br',
                properties: {},
                children: [],
              })
            }

            hasPreviousParagraph = true
            return child.children
          }
          return child
        })
      }

      // Generate id for headings
      if (node.tagName?.match(/^h\d$/)) {
        node.properties = node.properties || {}
        node.properties.id = String(node.properties?.id || slugs.slug(toString(node as any)))
          .replace(/-+/g, '-')
          .replace(/^-|-$/g, '')
          .replace(/^(\d)/, '_$1')
      }

      // Convert component-slot tags to template
      if (node.tagName === 'component-slot') {
        node.tagName = 'template'
      }

      // Hast has a special handling for template tags to read from `content` property instead of `children`
      // https://github.com/syntax-tree/hast-util-to-html/blob/c8d5f675173bb75bde36dd7e01c77010f0c41901/lib/handle/element.js#L81-L83
      // https://github.com/syntax-tree/hast#element
      const children = (
        node.tagName === 'template' && node.content?.children.length
          ? node.content.children
          : node.children
      )
        .map(child => compileToJSON(child, node)).filter(Boolean)

      const result = {
        type: 'element',
        tag: node.tagName,
        props: validateProps(node.tagName, node.properties),
        children,
      } as MDCNode

      if (options.keepPosition) {
        result.position = position
      }

      return result
    }

    // Keep non-newline text nodes
    if (node.type === 'text') {
      if (!/^\n+$/.test(node.value || '') || (parent as any)?.properties?.emptyLinePlaceholder) {
        return options.keepPosition ? { type: 'text', value: node.value, position } : { type: 'text', value: node.value }
      }
    }

    if (options.keepComments && node.type === 'comment') {
      return options.keepPosition ? { type: 'comment', value: node.value, position } : { type: 'comment', value: node.value }
    }

    // Remove other nodes from tree
    return null
  }

  this.Compiler = (tree: Root) => {
    const highlightStyles = new Map<RootContent, MDCElement>()
    const body = compileRoot(tree, highlightStyles)

    let excerpt = undefined
    const excerptIndex = tree.children.findIndex(node => node.type === 'comment' && node.value?.trim() === 'more')
    if (excerptIndex !== -1) {
      const excerptNodes = tree.children.slice(0, excerptIndex)
      const excerptHighlightRuns = collectHighlightRuns(excerptNodes)
      excerpt = compileRoot({ type: 'root', children: excerptNodes })

      const originalStyles: WeakSet<object> | undefined = Reflect.get(globalThis, Symbol.for('mdc:highlightState'))?.originalStyles
      const originalRuns = new Set<number>()
      const styles = new Map<number, MDCElement>()
      for (const node of tree.children.slice(excerptIndex + 1)) {
        const style = highlightStyles.get(node)
        const runId = node.data?.__mdcHighlightStyleRun
        if (!style || typeof runId !== 'number' || !excerptHighlightRuns.has(runId)) {
          continue
        }
        // Prefer the original over a plugin's copy, preserving the order of the selected nodes.
        const isOriginal = originalStyles?.has(node)
        if (styles.has(runId)) {
          if (originalRuns.has(runId) || !isOriginal) continue
          styles.delete(runId)
        }
        styles.set(runId, style)
        if (isOriginal) originalRuns.add(runId)
      }
      // A copy with different CSS or attributes (e.g. media="print") cannot replace the original.
      for (const node of excerptNodes) {
        const style = highlightStyles.get(node)
        const runId = node.data?.__mdcHighlightStyleRun
        if (!style || typeof runId !== 'number') continue
        const selected = styles.get(runId)
        if (selected && (originalStyles?.has(node) || sameStyle(style, selected))) {
          styles.delete(runId)
        }
      }
      excerpt.children.push(...styles.values())
    }

    // Top level text nodes are not allowed
    body.children = (body.children || []).filter(child => child.type !== 'text')

    return {
      body,
      excerpt,
    }
  }
}

function collectHighlightRuns(nodes: RootContent[], runs = new Set<number>()) {
  for (const node of nodes) {
    if (node.type !== 'element') {
      continue
    }
    const ids = node.data?.__mdcHighlightRuns
    if (Array.isArray(ids)) {
      for (const id of ids) runs.add(id)
    }
    const children = node.tagName === 'template' && node.content?.children.length ? node.content.children : node.children
    if (Array.isArray(children)) collectHighlightRuns(children, runs)
  }
  return runs
}

function sameStyle(a: MDCElement, b: MDCElement) {
  const left = a.props ?? {}
  const right = b.props ?? {}
  const keys = Object.keys(left)
  if (keys.length !== Object.keys(right).length) return false

  for (const key of keys) {
    if (!Object.hasOwn(right, key)) return false
    const x = left[key]
    const y = right[key]
    if (x === y) continue
    if (!Array.isArray(x) || !Array.isArray(y) || x.length !== y.length || x.some((item, i) => item !== y[i])) {
      return false
    }
  }
  return nodeTextContent(a) === nodeTextContent(b)
}
