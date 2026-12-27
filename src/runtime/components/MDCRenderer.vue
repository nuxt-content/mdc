<script lang="ts">
import { h, resolveComponent as vueResolveComponent, reactive, watch, Text, Comment, defineAsyncComponent, defineComponent, toRaw, computed, getCurrentInstance } from 'vue'
import destr from 'destr'
import { kebabCase, pascalCase } from 'scule'
import { find, html } from 'property-information'
import type { VNode, ConcreteComponent, PropType, DefineComponent } from 'vue'
import type { MDCElement, MDCNode, MDCRoot, MDCData, MDCRenderOptions } from '@nuxtjs/mdc'
import htmlTags from '../parser/utils/html-tags-list'
import { flatUnwrap, nodeTextContent } from '../utils/node'
import { pick } from '../utils'
import { isComponentPropViolation, isSafeDataPath, unsafePathKeys, validateProp, validateProps } from '../parser/utils/props'

type CreateElement = typeof h

/**
 *  Default slot name
 */
const DEFAULT_SLOT = 'default'

const rxOn = /^@|^v-on:/
const rxBind = /^:|^v-bind:/
const rxModel = /^v-model/
const nativeInputs = ['select', 'textarea', 'input']
const specialParentTags = new Set(['math', 'svg'])
const customElements = new Set<string>()

const proseComponentMap = Object.fromEntries(['p', 'a', 'blockquote', 'code', 'pre', 'code', 'em', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'hr', 'img', 'ul', 'ol', 'li', 'strong', 'table', 'thead', 'tbody', 'td', 'th', 'tr', 'script'].map(t => [t, `prose-${t}`]))

/**
 * Tags that are dangerous and should be rendered as plain text
 */
const dangerousTags = ['script', 'base']

/**
 * Tags that must not be used as root element when it comes from content (`data.component`)
 */
const unsafeRootTags = new Set([...dangerousTags, 'iframe', 'frame', 'frameset', 'embed', 'object', 'style', 'link', 'meta'])
const rxSafeTagName = /^[a-z][\w-]*$/i

export default defineComponent({
  name: 'MDCRenderer',
  props: {
    /**
     * Content to render
     */
    body: {
      type: Object as PropType<MDCRoot>,
      required: true,
    },
    /**
     * Document meta data
     */
    data: {
      type: Object,
      default: () => ({}),
    },
    /**
     * Class(es) to bind to the component
     */
    class: {
      type: [String, Object],
      default: undefined,
    },
    /**
     * Root tag to use for rendering
     */
    tag: {
      type: [String, Boolean],
      default: undefined,
    },
    /**
     * Whether or not to render Prose components instead of HTML tags
     */
    prose: {
      type: Boolean,
      default: undefined,
    },
    /**
     * The map of custom components to use for rendering.
     */
    components: {
      type: Object as PropType<Record<string, string | DefineComponent<any, any, any>>>,
      default: () => ({}),
    },
    /**
     * Tags to unwrap separated by spaces
     * Example: 'ul li'
     */
    unwrap: {
      type: [Boolean, String],
      default: false,
    },
  },
  async setup(props) {
    const app = getCurrentInstance()?.appContext?.app as unknown as { $nuxt: any }
    const $nuxt = app?.$nuxt
    const route = $nuxt?.$route || $nuxt?._route
    const { mdc } = $nuxt?.$config?.public || {}

    // Custom elements
    const customElementTags = mdc?.components?.customElements || mdc?.components?.custom
    if (customElementTags) {
      customElementTags.forEach((tag: string) => customElements.add(tag))
    }

    const tags = computed(() => ({
      ...(mdc?.components?.prose && props.prose !== false ? proseComponentMap : {}),
      ...(mdc?.components?.map || {}),
      // Document data is untrusted: it may only map tags to component names, never to component definitions
      ...Object.fromEntries(Object.entries(toRaw(props.data?.mdc?.components || {})).filter(([, value]) => typeof value === 'string')),
      ...props.components,
    }))

    const contentKey = computed(() => {
      const components = (props.body?.children || [])
        .map(n => (n as any).tag || n.type)
        .filter(t => !ignoreTag(t))

      return Array.from(new Set(components)).sort().join('.')
    })

    const runtimeData = reactive({
      ...props.data,
    })

    watch(() => props.data, (newData) => {
      Object.assign(runtimeData, newData)
    })

    await resolveContentComponents(props.body, { tags: tags.value })

    function updateRuntimeData(code: string, value: any) {
      // Paths come from the document: never write through a prototype
      if (!isSafeDataPath(code)) {
        return
      }
      const keys = code.split('.')
      const lastIndex = keys.length - 1
      return keys.reduce((o: any, k, i) => {
        if (!o || typeof o !== 'object') {
          return void 0
        }
        if (i === lastIndex) {
          o[k] = value
          return o[k]
        }
        return Object.prototype.hasOwnProperty.call(o, k) ? o[k] : void 0
      }, runtimeData as any)
    }

    // `data.component` usually comes from frontmatter, so unlike the `tag` prop it is untrusted
    const root = computed(() => {
      const component = props.data?.component
      let tag = props.tag || component?.name || component || 'div'
      let rootProps = component?.props
      if (!props.tag && component) {
        if (typeof tag !== 'string' || !rxSafeTagName.test(tag) || unsafeRootTags.has(tag.toLowerCase())) {
          tag = 'div'
        }
        if (rootProps) {
          rootProps = validateProps(tag, rootProps)
        }
      }
      return { tag, props: rootProps }
    })

    return { tags, contentKey, route, runtimeData, updateRuntimeData, root }
  },
  render(ctx: any) {
    const { tags, tag, body, data, contentKey, route, unwrap, runtimeData, updateRuntimeData } = ctx

    if (!body) {
      return null
    }

    const meta = { ...data, tags, $route: route, runtimeData, updateRuntimeData }

    const { tag: rootTag, props: rootProps } = ctx.root

    // Resolve root component
    const component: string | ConcreteComponent = tag !== false ? resolveComponentInstance(rootTag) : undefined

    // Return Vue component
    return component
      ? h(component as any, { ...rootProps, class: ctx.class, ...this.$attrs, key: contentKey }, { default: defaultSlotRenderer })
      : defaultSlotRenderer?.()

    function defaultSlotRenderer() {
      const defaultSlot = _renderSlots(body, h, { documentMeta: meta, parentScope: meta, resolveComponent: resolveComponentInstance })
      if (!defaultSlot?.default) {
        return null
      }
      if (unwrap) {
        return flatUnwrap(
          defaultSlot.default(),
          typeof unwrap === 'string' ? unwrap.split(' ') : ['*'],
        )
      }
      return defaultSlot.default()
    }
  },
})

/**
 * Render a markdown node
 */
function _renderNode(node: MDCNode, h: CreateElement, options: MDCRenderOptions, keyInParent: string): VNode {
  const { documentMeta, parentScope, resolveComponent } = options
  /**
   * Render Text node
   */
  if (node.type === 'text') {
    return h(Text, node.value)
  }

  if (node.type === 'comment') {
    return h(Comment, null, node.value)
  }

  const originalTag = node.tag!
  // Only a string tag may pick a component: never a value (object, function) from the document
  if (typeof originalTag !== 'string') {
    return h(Comment, null, 'invalid tag')
  }
  // `_ignoreMap` is an special prop to disables tag-mapper
  const renderTag: string = findMappedTag(node as MDCElement, documentMeta.tags)

  if (node.tag === 'binding') {
    return renderBinding(node, h, documentMeta, parentScope)
  }

  const _resolveComponent = isUnresolvableTag(renderTag) ? (component: unknown) => component : resolveComponent

  // Prevent script execution by converting dangerous tags to pre tags
  // This security check can be bypassed by Prose components.
  if (dangerousTags.includes(pascalCase(renderTag).toLowerCase())) {
    return h(
      'pre',
      { class: 'mdc-renderer-dangerous-tag' },
      '<' + renderTag + '>' + nodeTextContent(node) + '<' + '/' + renderTag + '>',
    )
  }

  const component = _resolveComponent(renderTag)
  if (typeof component === 'object') {
    component.tag = originalTag
  }

  const props = propsToData(node, documentMeta)
  if (keyInParent) {
    props.key = keyInParent
  }

  return h(
    component as any,
    props,
    _renderSlots(
      node,
      h,
      {
        documentMeta,
        parentScope: { ...parentScope, ...props },
        resolveComponent: _resolveComponent,
      }),
  )
}
/**
 * Create slots from `node` template children.
 */
function _renderSlots(node: MDCNode, h: CreateElement, options: MDCRenderOptions): Record<string, () => VNode[]> {
  const { documentMeta, parentScope, resolveComponent } = options
  const children: MDCNode[] = (node as MDCElement).children || []

  const slotNodes: Record<string, { props?: Record<string, any>, children: MDCNode[] }> = children.reduce((data, node) => {
    if (!isTemplate(node)) {
      data[DEFAULT_SLOT]!.children.push(node)
      return data
    }

    const slotName = getSlotName(node)
    data[slotName] = data[slotName] || { props: {}, children: [] }
    if (node.type === 'element') {
      data[slotName].props = node.props
      // Append children to slot
      data[slotName].children.push(...(node.children || []))
    }

    return data
  }, {
    [DEFAULT_SLOT]: { props: {}, children: [] },
  } as Record<string, { props?: Record<string, any>, children: MDCNode[] }>)

  const slots = Object.entries(slotNodes).reduce((slots, [name, { props, children }]) => {
    if (!children.length) {
      return slots
    }

    slots[name] = (data = {}) => {
      const scopedProps = pick(data, Object.keys(props || {}))
      let vNodes = children.map((child, index) => {
        return _renderNode(
          child,
          h,
          {
            documentMeta,
            parentScope: { ...parentScope, ...scopedProps },
            resolveComponent,
          },
          String((child as MDCElement).props?.key || index),
        )
      })

      if (props?.unwrap) {
        vNodes = flatUnwrap(vNodes, props.unwrap) as VNode[]
      }
      return mergeTextNodes(vNodes)
    }

    return slots
  }, {} as Record<string, (data?: Record<string, any>) => VNode[]>)

  return slots
}

function renderBinding(node: MDCElement, h: CreateElement, documentMeta: MDCData, parentScope: any = {}): VNode {
  const data = {
    ...documentMeta.runtimeData,
    ...parentScope,
    $document: documentMeta,
    $doc: documentMeta,
  }
  const splitter = /\.|\[(\d+)\]/
  const keys: string[] = node.props?.value.trim().split(splitter).filter(Boolean)
  const value = keys.reduce((data, key) => {
    if (data && typeof data === 'object' && !unsafePathKeys.has(key) && Object.prototype.hasOwnProperty.call(data, key)) {
      if (typeof data[key] === 'function') {
        return data[key]()
      }
      else {
        return data[key]
      }
    }
    return undefined
  }, data)
  const defaultValue = node.props?.defaultValue

  return h(Text, value ?? defaultValue ?? '')
}

/**
 * Create component data from node props.
 */
function propsToData(node: MDCElement, documentMeta: MDCData) {
  const { tag = '', props = {} } = node
  const data = Object.keys(props).reduce(function (data, key) {
    // Ignore internal `__ignoreMap` prop.
    if (key === '__ignoreMap') {
      return data
    }

    const value = props[key]

    // `v-model="foo"`
    if (rxModel.test(key)) {
      return propsToDataRxModel(key, value, data, documentMeta, { native: nativeInputs.includes(tag) })
    }

    // `v-bind="{foo: 'bar'}"`
    if (key === 'v-bind') {
      return propsToDataVBind(key, value, data, documentMeta)
    }

    // `v-on="foo"`
    if (rxOn.test(key)) {
      return propsToDataRxOn(key, value, data, documentMeta)
    }

    // `:foo="bar"`, `v-bind:foo="bar"`
    if (rxBind.test(key)) {
      return propsToDataRxBind(key, value, data, documentMeta)
    }

    const { attribute } = find(html, key)

    // Join string arrays using space, see: https://github.com/nuxt/content/issues/247
    if (Array.isArray(value) && value.every(v => typeof v === 'string')) {
      data[attribute] = value.join(' ')
      return data
    }

    data[attribute] = value

    return data
  }, {} as any)

  // Vue renders `true` as `download="true"`, which browsers take as the file name
  if ((tag === 'a' || tag === 'area') && data.download === true) {
    data.download = ''
  }

  // Never hand a component a value it could treat as a component definition, whatever the binding resolved to
  return Object.fromEntries(Object.entries(data).filter(([key, value]) => !isComponentPropViolation(key, value)))
}

/**
 * Handle `v-model`
 */
function propsToDataRxModel(key: string, value: any, data: any, documentMeta: MDCData, { native }: { native: boolean }) {
  const propName = key.match(/^v-model:([^=]+)/)?.[1] || 'modelValue'

  // As of yet we don't resolve custom v-model field/event names from components
  const field = native ? 'value' : propName
  const event = native ? 'onInput' : `onUpdate:${propName}`

  // The path is written to on input, so it must not reach a prototype (`__proto__.innerHTML`)
  if (!isSafeDataPath(value)) {
    console.warn(`[@nuxtjs/mdc] removing unsafe attribute: ${key}="${value}"`)
    return data
  }

  const resolved = evalInContext(value, documentMeta.runtimeData)

  // The field name comes from the document (`v-model:onerror`), so its resolved value must be re-validated.
  // The event handler is generated by us, so only the field is checked.
  if (!validateProp(field, resolved)) {
    console.warn(`[@nuxtjs/mdc] removing unsafe attribute: ${field}="${resolved}"`)
    return data
  }

  data[field] = resolved
  data[event] = (e: any) => {
    documentMeta.updateRuntimeData(value, native ? e.target?.value : e)
  }

  return data
}

/**
 * Handle object binding `v-bind`
 */
function propsToDataVBind(_key: string, value: any, data: any, documentMeta: MDCData) {
  const val = evalInContext(value, documentMeta)

  // A resolved `v-bind` is spread as props, so only a plain object is accepted and every entry is re-validated
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    for (const [key, item] of Object.entries(val)) {
      if (key !== '__proto__' && validateProp(key, item)) {
        data[key] = item
      }
      else {
        console.warn(`[@nuxtjs/mdc] removing unsafe attribute: ${key}="${item}"`)
      }
    }
  }

  return data
}

/**
 * Handle `v-on` and `@`
 */
function propsToDataRxOn(key: string, value: any, data: any, documentMeta: MDCData) {
  key = key.replace(rxOn, '')
  data.on = data.on || {}
  data.on[key] = () => evalInContext(value, documentMeta)
  return data
}

/**
 * Handle single binding `v-bind:` and `:`
 */
function propsToDataRxBind(key: string, value: any, data: any, documentMeta: MDCData) {
  key = key.replace(rxBind, '')
  const resolved = evalInContext(value, documentMeta)

  // The resolved value can come from the document, so re-validate it against the stripped prop name
  if (validateProp(key, resolved)) {
    data[key] = resolved
  }
  else {
    console.warn(`[@nuxtjs/mdc] removing unsafe attribute: ${key}="${resolved}"`)
  }

  return data
}

/**
 * Resolve component if it's a Vue component
 */
const resolveComponentInstance = (component: any) => {
  if (typeof component === 'string') {
    if (ignoreTag(component)) {
      return component
    }

    const _component = vueResolveComponent(pascalCase(component), false) as any

    if (!component || _component?.name === 'AsyncComponentWrapper') {
      return _component
    }

    if (typeof _component === 'string') {
      return _component
    }

    if ('setup' in _component) {
      return defineAsyncComponent(() => new Promise(resolve => resolve(_component)))
    }

    return _component
  }
  return component
}

/**
 * Evaluate value in specific context
 */
function evalInContext(code: string, context: any) {
  if (typeof code !== 'string') {
    return code
  }
  // Retrive value from context: only own properties are resolved, never the prototype chain.
  // Anything unresolved falls back to the literal (`:url='"https://example.prototype.com"'`).
  const result = code
    .split('.')
    .reduce((o: any, k) => {
      if (!o || typeof o !== 'object' || unsafePathKeys.has(k) || !Object.prototype.hasOwnProperty.call(o, k)) {
        return undefined
      }
      return o[k]
    }, context)

  return typeof result === 'undefined' ? destr(code) : result
}

/**
 * Get slot name out of a node
 */
function getSlotName(node: MDCNode) {
  let name = ''
  for (const propName of Object.keys((node as MDCElement).props || {})) {
    // Check if prop name correspond to a slot
    if (!propName.startsWith('#') && !propName.startsWith('v-slot:')) {
      continue
    }
    // Get slot name
    name = propName.split(/[:#]/, 2)[1]!
    break
  }
  return name || DEFAULT_SLOT
}

/**
 * Check if node is Vue template tag
 */
function isTemplate(node: MDCNode) {
  return (node as MDCElement).tag === 'template'
}

/**
 * Check if tag is a special tag that should not be resolved to a component
 */
function isUnresolvableTag(tag: unknown) {
  return specialParentTags.has(tag as string)
}

/**
 * Merge consequent Text nodes into single node
 */
function mergeTextNodes(nodes: Array<VNode>) {
  const mergedNodes: Array<VNode> = []
  for (const node of nodes) {
    const previousNode = mergedNodes[mergedNodes.length - 1]
    if (node.type === Text && previousNode?.type === Text) {
      previousNode.children = (previousNode.children as string) + node.children
    }
    else {
      mergedNodes.push(node)
    }
  }
  return mergedNodes
}

async function resolveContentComponents(body: MDCRoot, meta: Record<string, any>) {
  if (!body) {
    return
  }

  const components = Array.from(new Set(loadComponents(body, meta)))
  await Promise.all(components.map(async (c: any) => {
    if (c?.render || c?.ssrRender || c?.__ssrInlineRender) {
      return
    }
    const resolvedComponent = resolveComponentInstance(c) as any
    if (resolvedComponent?.__asyncLoader && !resolvedComponent.__asyncResolved) {
      await resolvedComponent.__asyncLoader()
    }
  }))

  function loadComponents(node: MDCRoot | MDCNode, documentMeta: Record<string, any>) {
    const tag = (node as MDCElement).tag

    if (node.type === 'text' || tag === 'binding' || node.type === 'comment' || (node.type !== 'root' && typeof tag !== 'string')) {
      return []
    }

    const renderTag: string = findMappedTag(node as MDCElement, documentMeta.tags)

    if (isUnresolvableTag(renderTag)) {
      return []
    }

    const components: string[] = []

    if (node.type !== 'root' && !ignoreTag(renderTag as any)) {
      components.push(renderTag)
    }
    for (const child of (node.children || [])) {
      components.push(...loadComponents(child, documentMeta))
    }
    return components
  }
}

function findMappedTag(node: MDCElement, tags: Record<string, string>) {
  const tag = node.tag

  if (!tag || typeof (node as MDCElement).props?.__ignoreMap !== 'undefined') {
    return tag
  }

  return tags[tag] || tags[pascalCase(tag)] || tags[kebabCase(node.tag)] || tag
}

function ignoreTag(tag: string) {
  // Checks if input tag is an html tag or
  const isCustomEl = (typeof tag === 'string')
    ? customElements.has(tag)
    : false
  return isCustomEl || htmlTags.has(tag)
}
</script>
