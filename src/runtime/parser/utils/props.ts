import { eventNames } from './event-names'

export const unsafeTags = [
  'object',
]

export const unsafeAttributes = [
  'srcdoc',
  'formaction',
  'innerhtml',
  'outerhtml',
  'textcontent',
  // Setting `protocol` on an anchor with a non-special scheme (`foo:alert(1)`) rewrites its `href` to `javascript:`
  'protocol',
  // Never a valid DOM attribute or Vue prop: assigning it on a props object changes its prototype
  '__proto__',
]

/**
 * Path segments that reach an object's prototype. They are never valid in a path into document data (`v-model`, `:prop`).
 */
export const unsafePathKeys = new Set(['__proto__', 'constructor', 'prototype'])

/**
 * Whether `path` is a non-empty dot path (`user.name`) whose segments are all non-empty and none reaches a prototype.
 */
export function isSafeDataPath(path: unknown): path is string {
  return typeof path === 'string'
    && path.length > 0
    && path.split('.').every(key => Boolean(key) && !unsafePathKeys.has(key.trim()))
}

const rxModelDirective = /^v-model/i

/**
 * Whether a `v-model` value is a plain string that doesn't reach a prototype through any of its `.`-separated segments.
 * JSON literals (`"title"`) are allowed: only their segments are checked.
 */
function isModelValueSafe(value: unknown, decoded: unknown) {
  if (typeof value !== 'string') {
    return false
  }
  return [value, decoded].every(item => typeof item !== 'string' || item.split('.').every(key => !unsafePathKeys.has(key.trim())))
}

export const unsafeLinkPrefix = [
  'javascript:',
  'data:text/html',
  'vbscript:',
  'data:text/javascript',
  'data:text/vbscript',
  'data:text/css',
  'data:text/plain',
  'data:text/xml',
]

function isAnchorLinkAllowed(value: string) {
  let decodedUrl = value
  try {
    decodedUrl = decodeURIComponent(value)
  }
  catch {
    // Malformed escapes (`100%`) are kept as-is and still checked below
  }
  const urlSanitized = decodedUrl.replace(/&#x([0-9a-f]+);?/gi, '')
    .replace(/&#(\d+);?/g, '')
    .replace(/&[a-z]+;?/gi, '')

  try {
    const url = new URL(urlSanitized, 'http://example.com')
    if (url.origin === 'http://example.com') {
      return true
    }

    if (unsafeLinkPrefix.some(prefix => url.href.toLowerCase().startsWith(prefix))) {
      return false
    }
  }
  catch {
    return false
  }

  return true
}

/**
 * Props components use to pick the element or component to render.
 */
const componentSelectors = ['as', 'is', 'tag']

/**
 * `as` / `is` end up as an element name, so they must be a plain tag or component name: Vue's server renderer
 * writes anything else (`img src=x onerror=…`) into the opening tag. These tags also run or load code from their
 * content or attributes.
 */
const rxSafeSelectorName = /^[a-z][\w-]*$/i
const unsafeSelectorTags = new Set(['script', 'style', 'iframe', 'frame', 'frameset', 'object', 'embed', 'applet', 'base', 'link', 'meta', 'noscript'])

/**
 * Keys that make a plain object a Vue component definition.
 * Markdown and JSON can't carry functions, so an object with these keys is never a legit component.
 */
const componentOptionKeys = new Set(['template', 'render', 'ssrrender', 'setup', 'extends', 'mixins'])

/**
 * Prefix of Vue's internal markers, such as `__v_isVNode`: an object with one is treated as a VNode or reactive value.
 */
const vueInternalKeyPrefix = '__v_'

/**
 * Whether `as` / `is` holds something other than a plain, safe tag name, or `tag` holds a function or plain object
 * (a component definition). `tag` is also a common data key (`tag: ['vue', 'nuxt']`), so arrays and primitives are kept.
 */
function isSelectorViolation(name: string, value: unknown) {
  if (!componentSelectors.includes(name)) {
    return false
  }
  if (name === 'tag') {
    return typeof value === 'function' || (typeof value === 'object' && value !== null && !Array.isArray(value))
  }
  return value != null && (typeof value !== 'string' || !rxSafeSelectorName.test(value) || unsafeSelectorTags.has(value.toLowerCase()))
}

/**
 * Vue event listener directives (`@click`, `v-on:custom`), after an optional binding prefix or force modifier.
 * They never carry plain data, so they are blocked whatever the event name.
 */
const rxEventDirective = /^(?::|v-bind:|v-model:)?[.^]?(?:@|v-on:)/i

/**
 * Vue's `.prop` / `^attr` force modifiers, after an optional binding prefix (`.foo`, `:.foo`, `v-bind:^foo`).
 * They force a DOM property or attribute write (even while hydrating) and are never needed by document content.
 */
const rxForceModifier = /^(?::|v-bind:|v-model:)?[.^]/i

/**
 * Attributes that hold a URL. `xlink:href` is a literal attribute name; `xlinkhref` is its HAST (`xLinkHref`) form.
 * `to` / `from` / `by` are the values SVG `<animate>` / `<set>` write into the animated attribute (`href`).
 */
const urlAttributes = new Set(['href', 'src', 'xlinkhref', 'xlink:href', 'action', 'to', 'from', 'by'])

/**
 * Whether every URL an SVG animation `values` list (`a;b;c`) can write into an attribute is allowed.
 * Array items (at any depth) are split on `;` too: Vue stringifies an array into a single `values` attribute.
 */
function isAnimationValuesAllowed(value: unknown): boolean {
  // Iterative with a visited set: cyclic arrays (YAML anchors) neither overflow the stack nor get scanned twice
  const seen = new Set<unknown[]>()
  const pending: unknown[] = [value]
  while (pending.length) {
    const current = pending.pop()
    if (current === null || current === undefined) {
      continue
    }
    if (Array.isArray(current)) {
      if (!seen.has(current)) {
        seen.add(current)
        for (const item of current) {
          pending.push(item)
        }
      }
      continue
    }
    if (!String(current).split(';').every(item => isAnchorLinkAllowed(item.trim()))) {
      return false
    }
  }
  return true
}

/**
 * Whether a normalized prop name is an `on<event>` handler for a DOM event (`onerror`, `onclick.once`) or a
 * vendor-prefixed one (`onwebkit…`, `onmoz…`). Other `on*` names (`online`, `once`, `onSale`) are plain data.
 */
function isEventHandlerName(name: string): boolean {
  if (!name.startsWith('on')) {
    return false
  }
  const dot = name.indexOf('.')
  const event = dot === -1 ? name.slice(2) : name.slice(2, dot)
  return eventNames.has(event) || /^(?:webkit|moz)/.test(event)
}

/**
 * Whether an object key makes the object a Vue component definition or VNode.
 */
function isComponentKey(key: string) {
  const name = key.toLowerCase()
  return componentOptionKeys.has(name) || name.startsWith(vueInternalKeyPrefix)
}

/**
 * Whether a prop value could make Vue treat it as a component or VNode:
 * `as` / `is` must be plain tag names, `tag` no plain object or function, and no object at any depth may carry component options or Vue internal markers.
 */
export const isComponentPropViolation = (attribute: string, value: unknown) => {
  if (isSelectorViolation(normalizePropName(attribute), value)) {
    return true
  }
  // Iterative with a visited set: cyclic or shared values neither overflow the stack nor get scanned twice
  const seen = new Set<object>()
  const pending: unknown[] = [value]
  while (pending.length) {
    const current = pending.pop()
    if (typeof current !== 'object' || current === null || seen.has(current)) {
      continue
    }
    seen.add(current)
    for (const [key, item] of Object.entries(current)) {
      if (!Array.isArray(current) && isComponentKey(key)) {
        return true
      }
      pending.push(item)
    }
  }
  return false
}

const rxBinding = /^(?::|v-bind:|v-model:)/

function normalizePropName(attribute: string) {
  return attribute.toLowerCase()
    // `:`/`v-bind:`/`v-model:` bindings, then Vue's `.prop` / `^attr` force modifiers
    // (plain `v-model` keeps its name: it is not a binding into a single prop)
    .replace(/^(?::|v-bind:|v-model:)?[.^]?/, '')
    .replace(/^(@|v-on:)/, 'on')
}

/**
 * Decode a bound (`:prop` / `v-bind` / `v-model:prop`) value the way the renderer does, so it can be checked as a JS value.
 * Values that are not JSON are paths into the document data; the renderer resolves and re-checks them at render time.
 */
function decodeBoundValue(attribute: string, value: unknown) {
  if ((attribute === 'v-bind' || rxBinding.test(attribute)) && typeof value === 'string') {
    try {
      return JSON.parse(value)
    }
    catch {
      return value
    }
  }
  return value
}

/**
 * Check the entries of an object or array value. Components can spread a bound object onto an element
 * (`v-bind="props.avatar"`), so every key of a nested object must pass the same check as an attribute.
 * Each object or array is visited once: YAML anchors in frontmatter can make values cyclic or shared.
 */
function validateNestedValue(value: unknown, seen: Set<object>): boolean {
  if (typeof value !== 'object' || value === null || seen.has(value)) {
    return true
  }
  seen.add(value)

  // Array items have no key of their own: the array as a whole was already checked against its prop name
  if (Array.isArray(value)) {
    return value.every(item => validateNestedValue(item, seen))
  }

  return Object.entries(value).every(([key, item]) => !isComponentKey(key) && validatePropValue(key, item, seen))
}

function validatePropValue(attribute: string, value: any, seen: Set<object>): boolean {
  const decoded = decodeBoundValue(attribute, value)

  // `v-bind='{...}'` spreads its keys as props, so every entry must pass the full check on its own.
  // The entries are already decoded, so keys are only normalized (a plain key isn't JSON-decoded again).
  if (attribute === 'v-bind' && typeof decoded === 'object' && decoded !== null && !Array.isArray(decoded)) {
    // YAML anchors in frontmatter can make an object reference itself: each one is only spread once
    if (seen.has(decoded)) {
      return true
    }
    seen.add(decoded)
    return Object.entries(decoded).every(([key, item]) => validatePropValue(key, item, seen))
  }

  const name = normalizePropName(attribute)

  // `v-model` writes into the document data at the given path, so it must never reach a prototype
  if (rxModelDirective.test(attribute) && !isModelValueSafe(value, decoded)) {
    return false
  }

  if (isSelectorViolation(name, decoded)) {
    return false
  }

  if (rxEventDirective.test(attribute) || rxForceModifier.test(attribute) || isEventHandlerName(name) || unsafeAttributes.includes(name)) {
    return false
  }

  if (name === 'values' && !isAnimationValuesAllowed(decoded)) {
    return false
  }

  if (urlAttributes.has(name)) {
    // URL checks run on the decoded value: a bound `:src` carries JSON quotes that would hide the scheme.
    // Non-string values are checked as the string the renderer writes (`['javascript:…']` renders as `javascript:…`).
    if (decoded !== null && decoded !== undefined && !isAnchorLinkAllowed(String(decoded))) {
      return false
    }
  }

  return validateNestedValue(decoded, seen)
}

export const validateProp = (attribute: string, value: any): boolean => validatePropValue(attribute, value, new Set<object>())

export const validateProps = (type: string, props?: Record<string, any>) => {
  /**
   * If the tag is marked as unsafe, drop all props
   */
  if (unsafeTags.includes(type.toLowerCase())) {
    return {}
  }

  if (!props) {
    return {}
  }
  props = Object.fromEntries(
    Object.entries(props).filter(([name, value]) => {
      // remove duplicate props `:name` and `name`
      if (props?.[`:${name}`]) {
        return false
      }
      const isValid = validateProp(name, value)

      if (!isValid) {
        console.warn(`[@nuxtjs/mdc] removing unsafe attribute: ${name}="${value}"`)
      }

      return isValid
    }),
  )

  if (type === 'pre') {
    if (typeof props.highlights === 'string') {
      props.highlights = props.highlights.split(' ').map(i => Number.parseInt(i))
    }
  }

  return props
}
