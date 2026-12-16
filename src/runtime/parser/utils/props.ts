export const unsafeTags = [
  'object',
]

export const unsafeAttributes = [
  'srcdoc',
  'formaction',
  'innerhtml',
  'outerhtml',
]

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
 * Props whose value must be a string, as components use them to pick the element or component to render.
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
 * Whether `as` / `is` / `tag` holds something other than a string (`as` / `is`: other than a plain, safe tag name).
 */
function isSelectorViolation(name: string, value: unknown) {
  if (!componentSelectors.includes(name)) {
    return false
  }
  if (typeof value !== 'string') {
    return true
  }
  return (name === 'as' || name === 'is') && (!rxSafeSelectorName.test(value) || unsafeSelectorTags.has(value.toLowerCase()))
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
 * `as` / `is` / `tag` must be strings (`as` / `is` plain tag names), and no object at any depth may carry component options or Vue internal markers.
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
  if (isSelectorViolation(name, decoded)) {
    return false
  }

  if (name.startsWith('on') || unsafeAttributes.includes(name)) {
    return false
  }

  // `xlink:href` is a literal attribute name; `xlinkhref` is its HAST (`xLinkHref`) form
  if (name === 'href' || name === 'src' || name === 'xlinkhref' || name === 'xlink:href' || name === 'action') {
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
