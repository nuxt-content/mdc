import { expect, it } from 'vitest'
import { parseMarkdown } from '../utils/parser'
import type { MDCElement } from '../../src/types'
import { validateProp, validateProps } from '../../src/runtime/parser/utils/props'

const md = `\
<!-- anchol link -->
[a](javascript://www.google.com%0Aprompt(1))
[a](JaVaScRiPt:alert(1))
[XSS](vbscript:alert(document.domain))
<javascript:prompt(document.cookie)>
[x](y '<style>')
<a href="jav&#x09;ascript:alert('XSS');">Click Me</a>

<!-- image -->

![](x){onerror=alert(1) onload="alert('XSS')" }
![a]("onerror="alert(1))
![](contenteditable/autofocus/onfocus=confirm('qwq')//)">
![XSS](data:text/html;base64,PHNjcmlwdD5hbGVydCgnWFNTJyk8L3NjcmlwdD4K)
<img src=x onerror=alert(1) onload="alert('XSS')" />
<img src=x onerror=alert(1)>">yep</a>
![XSS]("onerror="alert('XSS'))
![XSS](https://www.example.com/image.png"onload="alert('XSS'))
![onload](https://www.example.com/image.png"onload="alert('ImageOnLoad'))
![onerror]("onerror="alert('ImageOnError'))

<!-- iframe -->

:iframe{src=x onerror=alert(1) onload="alert('XSS')" }
<iframe src=x onerror=alert(1) onload="alert('XSS')" />

`.trim()

it('XSS generic payloads', async () => {
  const { data, body } = await parseMarkdown(md)

  expect(Object.keys(data)).toHaveLength(2)

  for (const node of (body.children[0] as MDCElement).children) {
    const props = (node as MDCElement).props || {}
    expect(Object.entries(props as Record<string, any>).every(([k, v]) => validateProp(k, v))).toBeTruthy()
  }
})

it('should strip plain javascript: href from anchor elements', async () => {
  const { body } = await parseMarkdown(`\
<a href="javascript:alert(1)">this gets sanitized, yay!</a>
`.trim())

  const p = body.children[0] as MDCElement
  const a = p.children?.[0] as MDCElement

  expect(a.tag).toBe('a')
  expect(a.props?.href).toBeUndefined()
})

it('XSS payloads with HTML entities should be caught', async () => {
  const md = `\
## XSS payloads with HTML entities
<a href="jav&#x09;ascript:alert('XSS');">Click Me 1</a>
<a href="jav&#x0A;ascript:alert('XSS');">Click Me 2</a>
<a href="jav&#10;ascript:alert('XSS');">Click Me 3</a>
<a href="&#x09;javascript:alert('XSS');">Click Me 4</a>

`.trim()

  // set the number of assertions to expect
  expect.assertions(5)

  const { data, body } = await parseMarkdown(md)

  expect(Object.keys(data)).toHaveLength(2)

  for (const node of (body.children[1] as MDCElement).children) {
    const props = (node as MDCElement).props || {}

    if ((node as MDCElement).tag === 'a') {
      expect(Object.keys(props)).toHaveLength(0)
    }
  }
})

it('should block xlink:href on SVG anchor elements', async () => {
  const { body } = await parseMarkdown(`\
<svg viewBox="0 0 10 10">
  <a xlink:href="javascript:alert(1)">click</a>
</svg>
`.trim())

  const svg = body.children[0] as MDCElement
  const a = svg.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'a')

  expect(a).toBeDefined()
  expect((a as MDCElement).props?.xLinkHref).toBeUndefined()
})

it('should block data:text/html on iframe src', async () => {
  const { body } = await parseMarkdown(`\
<iframe src="data:text/html,<script>alert(1)</script>"></iframe>
`.trim())

  const iframe = body.children[0] as MDCElement
  expect(iframe.props?.src).toBeUndefined()
})

it('should block data:text/html on anchor href', async () => {
  const { body } = await parseMarkdown(`\
<a href="data:text/html,<script>alert(1)</script>">click</a>
`.trim())

  const p = body.children[0] as MDCElement
  const a = p.children?.[0] as MDCElement
  expect(a.props?.href).toBeUndefined()
})

it('should allow safe xlink:href values', async () => {
  expect(validateProp('xlinkhref', 'https://example.com')).toBe(true)
  expect(validateProp('xLinkHref', 'https://example.com')).toBe(true)
  expect(validateProp('xlink:href', 'https://example.com')).toBe(true)
  expect(validateProp('xlinkhref', '/relative/path')).toBe(true)
})

it('should block xlink:href bindings and v-bind spreads with javascript: URLs', async () => {
  expect(validateProp('xlink:href', 'javascript:alert(1)')).toBe(false)
  expect(validateProp(':xlink:href', '"javascript:alert(1)"')).toBe(false)
  expect(validateProp('v-bind:xlink:href', 'javascript:alert(1)')).toBe(false)
  expect(validateProp('v-model:xlink:href', 'javascript:alert(1)')).toBe(false)
  expect(validateProp('v-bind', '{"xlink:href":"javascript:alert(1)"}')).toBe(false)
  // a key resolved from frontmatter is checked as the plain attribute name it becomes
  expect(validateProps('a', { 'xlink:href': 'javascript:alert(1)', 'title': 'ok' })).toEqual({ title: 'ok' })

  expect(validateProp('xlink:href', '/relative/path')).toBe(true)
  expect(validateProp(':xlink:href', '"/relative/path"')).toBe(true)

  const payloads = [
    `<svg viewBox="0 0 10 10">\n  <a v-bind='{"xlink:href":"javascript:alert(1)"}'>click</a>\n</svg>`,
    `<svg viewBox="0 0 10 10">\n  <a :xlink:href='"javascript:alert(1)"'>click</a>\n</svg>`,
  ]

  for (const md of payloads) {
    const { body } = await parseMarkdown(md)
    const svg = body.children[0] as MDCElement
    const a = svg.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'a')

    expect(a).toBeDefined()
    expect((a as MDCElement).props, md).toEqual({})
  }
})

it('should block Vue directive-form event handlers and unsafe URLs', () => {
  const payloads: Array<[string, string]> = [
    [':onerror', 'alert(1)'],
    [':onload', 'alert(1)'],
    ['v-bind:onerror', 'alert(1)'],
    ['@click', 'alert(1)'],
    ['v-on:click', 'alert(1)'],
    [':href', 'javascript:alert(1)'],
    ['v-bind:href', 'javascript:alert(1)'],
    [':src', 'javascript:alert(1)'],
    ['v-bind:src', 'data:text/html,<script>alert(1)</script>'],
  ]

  for (const [attribute, value] of payloads) {
    expect(validateProp(attribute, value), `${attribute}="${value}"`).toBe(false)
  }
})

it('should block innerHTML and Vue .prop/^attr modifier bypasses', () => {
  const payloads: Array<[string, string]> = [
    ['innerHTML', '<img src=x onerror=alert(1)>'],
    [':innerHTML', '<img src=x onerror=alert(1)>'],
    ['outerHTML', '<img src=x onerror=alert(1)>'],
    ['.innerHTML', '<img src=x onerror=alert(1)>'],
    [':.innerHTML', '<img src=x onerror=alert(1)>'],
    ['.srcdoc', '<script>alert(1)</script>'],
    ['^srcdoc', '<script>alert(1)</script>'],
    ['.onclick', 'alert(1)'],
    ['^href', 'javascript:alert(1)'],
    ['action', 'javascript:alert(1)'],
  ]

  for (const [attribute, value] of payloads) {
    expect(validateProp(attribute, value), `${attribute}="${value}"`).toBe(false)
  }
})

it('should drop all props of unsafe tags regardless of case', () => {
  expect(validateProps('OBJECT', { data: 'javascript:alert(1)' })).toEqual({})
})

it('should allow safe Vue directive-form href and src values', () => {
  expect(validateProp(':href', 'https://example.com')).toBe(true)
  expect(validateProp('v-bind:href', '/relative/path')).toBe(true)
  expect(validateProp(':src', 'https://example.com/image.png')).toBe(true)
})

it('should strip Vue directive-form unsafe attributes from parsed HTML', async () => {
  const { body } = await parseMarkdown(`\
<p>
  <img :src="x" :onerror="alert(1)">
  <a :href="javascript:alert(1)">click</a>
  <svg :onload="alert(1)"></svg>
</p>
`.trim())

  const p = body.children[0] as MDCElement
  const img = p.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'img')
  const a = p.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'a')
  const svg = p.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'svg')

  expect(img?.props?.onerror ?? img?.props?.[':onerror']).toBeUndefined()
  expect(a?.props?.href ?? a?.props?.[':href']).toBeUndefined()
  expect(svg?.props?.onload ?? svg?.props?.[':onload']).toBeUndefined()
})

it('should strip v-bind directive-form unsafe attributes from parsed HTML', async () => {
  const { body } = await parseMarkdown(`\
<a v-bind:href="javascript:alert(1)">click</a>
`.trim())

  const p = body.children[0] as MDCElement
  const a = p.children?.[0] as MDCElement

  expect(a.props?.href ?? a.props?.['v-bind:href']).toBeUndefined()
})

it('should drop bound props that could be used as a component', async () => {
  const { body } = await parseMarkdown(`\
::comp{:as='{"template":"<b>x</b>"}' :is='["a"]' :tag='{"name":"div"}' v-bind='{"as":{"template":"x"}}'}
::

::comp{:icon='{"extends":{"template":"<b>x</b>"}}' :items='[{"render":"x"}]' v-bind:config='{"SETUP":1}' :options='{"mixins":[]}' :value='{"ssrRender":"x"}'}
::

::comp{:icon='{"__v_isVNode":true,"type":"script"}' :items='[{"label":{"__v_skip":true}}]'}
::

::comp
---
icon:
  extends:
    template: "<b>x</b>"
---
::
`)

  for (const node of body.children) {
    expect((node as MDCElement).props).toEqual({})
  }
})

it('should drop `as` / `is` that are not plain tag names or name a tag that runs code', async () => {
  const { body } = await parseMarkdown(`\
::comp{as="img src=x onerror=alert(1)"}
::

::comp{:as='"svg onload=alert(1)"' is="SCRIPT"}
::

::comp{as="iframe" :is='"object"'}
::
`)

  for (const node of body.children) {
    expect((node as MDCElement).props).toEqual({})
  }
})

it('should keep string tags and data-valued bound props', async () => {
  const { body } = await parseMarkdown(`\
::comp{as="section" :is='"article"' :tag="path.to.value" :items='[{"label":"a"}]' :options='{"k":"v"}' v-bind='{"size":"lg"}'}
::
`)

  expect((body.children[0] as MDCElement).props).toEqual({
    'as': 'section',
    ':is': '"article"',
    ':tag': 'path.to.value',
    ':items': '[{"label":"a"}]',
    ':options': '{"k":"v"}',
    'v-bind': '{"size":"lg"}',
  })
})

it('should drop component-like root props from frontmatter', () => {
  expect(validateProps('div', { as: { template: 'x' }, config: { nested: [{ extends: {} }] }, id: 'root', items: [{ label: 'a' }] }))
    .toEqual({ id: 'root', items: [{ label: 'a' }] })
})

it('should drop v-bind object spread props with XSS payloads', async () => {
  const payloads = [
    `{"innerHTML":"<img src=x onerror=alert(1)>"}`,
    `{"onerror":"alert(1)"}`,
    `{"src":"javascript:alert(1)"}`,
    `{"srcdoc":"<script>alert(1)</script>"}`,
    `{"onClick":"alert(1)"}`,
  ]

  for (const spread of payloads) {
    const { body } = await parseMarkdown(`::div{v-bind='${spread}'}\n::\n`)
    expect((body.children[0] as MDCElement).props, spread).toEqual({})
  }
})

it('should drop v-bind object spread props on inline nodes', async () => {
  const { body } = await parseMarkdown(`\
![a](/x.png){v-bind='{"onerror":"alert(1)"}'}
`.trim())

  const p = body.children[0] as MDCElement
  const img = p.children?.[0] as MDCElement

  expect(img.tag).toBe('img')
  expect(img.props?.['v-bind']).toBeUndefined()
})

it('should not overflow on cyclic v-bind objects and still check their entries', () => {
  const cyclic: Record<string, any> = { class: 'safe' }
  cyclic['v-bind'] = cyclic

  expect(() => validateProp('v-bind', cyclic)).not.toThrow()
  expect(validateProp('v-bind', cyclic)).toBe(true)
  expect(validateProp('v-bind', { 'v-bind': cyclic, 'title': 'ok' })).toBe(true)

  const unsafe: Record<string, any> = { onerror: 'alert(1)' }
  unsafe['v-bind'] = unsafe
  expect(() => validateProp('v-bind', unsafe)).not.toThrow()
  expect(validateProp('v-bind', unsafe)).toBe(false)

  const first: Record<string, any> = {}
  const second: Record<string, any> = { innerHTML: '<img src=x onerror=alert(1)>' }
  first['v-bind'] = second
  second['v-bind'] = first
  expect(() => validateProp('v-bind', first)).not.toThrow()
  expect(validateProp('v-bind', first)).toBe(false)
})

it('should strip v-model: bound event handlers', async () => {
  expect(validateProp('v-model:onerror', 'alert(1)')).toBe(false)
  expect(validateProp('v-model:onClick', 'alert(1)')).toBe(false)
  expect(validateProp('v-model:src', 'javascript:alert(1)')).toBe(false)
  // plain `v-model` is not a binding into a single prop and stays allowed
  expect(validateProp('v-model', 'name')).toBe(true)

  const { body } = await parseMarkdown(`\
<img v-model:onerror="alert(1)" src="/x.png">
`.trim())

  const img = body.children[0] as MDCElement
  expect(img.props?.['v-model:onerror']).toBeUndefined()
  expect(img.props?.onerror).toBeUndefined()
})

it('should decode JSON-quoted v-model: values at parse time', () => {
  expect(validateProp('v-model:src', '"javascript:alert(1)"')).toBe(false)
  expect(validateProp('v-model:onerror', '"alert(1)"')).toBe(false)
  expect(validateProp('v-model:foo', '{"template":"x"}')).toBe(false)

  expect(validateProp('v-model:title', '"title"')).toBe(true)
  // plain `v-model` is not a binding into a single prop and is still not decoded
  expect(validateProp('v-model', '"javascript:alert(1)"')).toBe(true)
})

it('should check bound URL props against the decoded value', () => {
  expect(validateProp(':src', '"javascript:alert(1)"')).toBe(false)
  expect(validateProp(':href', '"data:text/html,<script>alert(1)</script>"')).toBe(false)
  expect(validateProp(':src', '"/x.png"')).toBe(true)
  expect(validateProp(':href', '"/foo"')).toBe(true)

  // non-string values must not crash the URL check
  expect(validateProp(':src', 5)).toBe(true)
  expect(validateProp(':src', { a: 1 })).toBe(true)
  expect(validateProp('href', '100%')).toBe(true)
  // a resolved array is rendered as its string form
  expect(validateProp('src', ['javascript:alert(1)'])).toBe(false)
})

it('should drop :src that hides javascript: in JSON quotes from parsed HTML', async () => {
  const { body } = await parseMarkdown(`<img :src='"javascript:alert(1)"'>`)

  const img = body.children[0] as MDCElement
  expect(img.props?.[':src']).toBeUndefined()
})

it('should keep legitimate bound and spread props', async () => {
  expect(validateProp('v-bind', '{"class":"a","title":"b"}')).toBe(true)
  expect(validateProp(':count', '5')).toBe(true)
  expect(validateProp(':items', '["a","b"]')).toBe(true)
  expect(validateProp(':href', '/foo')).toBe(true)
  expect(validateProp('v-model', 'name')).toBe(true)
  expect(validateProp('v-bind', 'someFrontmatterPath')).toBe(true)

  const { body } = await parseMarkdown(`\
::comp{v-bind='{"class":"a","title":"b"}'}
::
`.trim())

  expect((body.children[0] as MDCElement).props).toEqual({ 'v-bind': '{"class":"a","title":"b"}' })
})

it('should validate plain resolved key/value pairs', () => {
  expect(validateProp('innerHTML', '<img src=x onerror=alert(1)>')).toBe(false)
  expect(validateProp('src', 'javascript:alert(1)')).toBe(false)
  expect(validateProp('onerror', 'x')).toBe(false)
  expect(validateProp('class', 'foo')).toBe(true)
  expect(validateProp('style', { color: 'red' })).toBe(true)
})

it('should drop unsafe keys inside bound object props', async () => {
  const payloads = [
    `:avatar='{"src":"x","onerror":"alert(1)"}'`,
    `:avatar='{"onClick":"alert(1)"}'`,
    `:avatar='{"innerHTML":"<img src=x onerror=alert(1)>"}'`,
    `:avatar='{"outerHTML":"<img src=x onerror=alert(1)>"}'`,
    `:frame='{"srcdoc":"<script>alert(1)</script>"}'`,
    `:button='{"formaction":"javascript:alert(1)"}'`,
    `:link='{"href":"javascript:alert(1)"}'`,
    `:link='{"href":"data:text/html,<script>alert(1)</script>"}'`,
    `:avatar='{"src":"javascript:alert(1)"}'`,
    `:icon='{"xlink:href":"javascript:alert(1)"}'`,
    `:icon='{"xLinkHref":"javascript:alert(1)"}'`,
    `:form='{"action":"javascript:alert(1)"}'`,
    `:link='{"as":"img src=x onerror=alert(1)"}'`,
    `:link='{"is":"script"}'`,
    `:link='{"as":{"name":"div"}}'`,
    `v-bind:avatar='{"onerror":"alert(1)"}'`,
  ]

  for (const prop of payloads) {
    const { body } = await parseMarkdown(`:prose-badge[b]{${prop}}\n`)
    const badge = body.children[0] as MDCElement
    expect(badge.tag).toBe('prose-badge')
    expect(badge.props, prop).toEqual({})
  }
})

it('should drop unsafe keys in deeply nested objects and arrays', () => {
  expect(validateProp(':items', '[{"avatar":{"onerror":"alert(1)"}}]')).toBe(false)
  expect(validateProp(':items', '[[{"href":"javascript:alert(1)"}]]')).toBe(false)
  expect(validateProp(':items', '[{"label":"a","children":[{"to":"/a","link":{"href":"javascript:alert(1)"}}]}]')).toBe(false)
  expect(validateProp(':config', '{"a":{"b":{"c":{"innerHTML":"<b>x</b>"}}}}')).toBe(false)
  expect(validateProp('v-bind', '{"avatar":{"src":"x","onerror":"alert(1)"}}')).toBe(false)
  expect(validateProp('v-bind', '{"items":[{"srcdoc":"<script>alert(1)</script>"}]}')).toBe(false)
  expect(validateProp('v-bind', '{"ui":{"link":{"is":"iframe"}}}')).toBe(false)

  // resolved (frontmatter) values and root props are plain objects / arrays
  expect(validateProp('avatar', { src: 'x', onerror: 'alert(1)' })).toBe(false)
  expect(validateProp('items', [{ link: { href: 'javascript:alert(1)' } }])).toBe(false)
  expect(validateProps('div', { id: 'root', avatar: { onerror: 'alert(1)' }, items: [{ href: 'javascript:alert(1)' }] }))
    .toEqual({ id: 'root' })
})

it('should drop unsafe nested keys from YAML component props', async () => {
  const { body } = await parseMarkdown(`\
::comp
---
avatar:
  src: x
  onerror: alert(1)
items:
  - label: a
    href: "javascript:alert(1)"
safe:
  src: /x.png
  alt: ok
---
::
`)

  expect((body.children[0] as MDCElement).props).toEqual({ ':safe': '{"src":"/x.png","alt":"ok"}' })
})

it('should not overflow on cyclic objects and arrays and still check their entries', () => {
  const safeObject: Record<string, any> = { src: '/x.png' }
  safeObject.self = safeObject
  expect(() => validateProp('avatar', safeObject)).not.toThrow()
  expect(validateProp('avatar', safeObject)).toBe(true)

  const unsafeObject: Record<string, any> = { src: '/x.png' }
  unsafeObject.child = { parent: unsafeObject, onerror: 'alert(1)' }
  expect(() => validateProp('avatar', unsafeObject)).not.toThrow()
  expect(validateProp('avatar', unsafeObject)).toBe(false)

  const safeArray: any[] = [{ label: 'a' }]
  safeArray.push(safeArray)
  expect(() => validateProp('items', safeArray)).not.toThrow()
  expect(validateProp('items', safeArray)).toBe(true)

  const unsafeArray: any[] = []
  unsafeArray.push(unsafeArray, { items: unsafeArray, href: 'javascript:alert(1)' })
  expect(() => validateProp('items', unsafeArray)).not.toThrow()
  expect(validateProp('items', unsafeArray)).toBe(false)
})

it('should keep safe bound objects and arrays', async () => {
  expect(validateProp(':avatar', '{"src":"/x.png","alt":"ok"}')).toBe(true)
  expect(validateProp(':items', '[{"label":"a","href":"/docs"}]')).toBe(true)
  expect(validateProp(':style', '{"color":"red"}')).toBe(true)
  expect(validateProp(':items', '[[{"href":"https://example.com"}]]')).toBe(true)
  expect(validateProp('v-bind', '{"avatar":{"src":"/x.png"},"items":[{"as":"span"}]}')).toBe(true)
  expect(validateProp('avatar', { src: '/x.png', alt: 'ok', ui: { root: 'rounded' } })).toBe(true)

  const { body } = await parseMarkdown(`:prose-badge[b]{:avatar='{"src":"/x.png","alt":"ok"}'}\n`)
  const badge = body.children[0] as MDCElement
  expect(badge.props).toEqual({ ':avatar': '{"src":"/x.png","alt":"ok"}' })
})

it('should keep benign `on*` data keys and drop DOM event handlers', async () => {
  const benign = ['online', 'once', 'only', 'one', 'onboarding', 'onSale', 'onMsgId']
  for (const key of benign) {
    expect(validateProp(key, 'x'), key).toBe(true)
    expect(validateProp(`:${key}`, '"x"'), key).toBe(true)
    expect(validateProp(':data', JSON.stringify({ [key]: 'x' })), key).toBe(true)
    expect(validateProp(':items', JSON.stringify([{ nested: { [key]: 'x' } }])), key).toBe(true)
  }

  const handlers = ['onerror', 'onload', 'onClick', 'ononline', 'onwebkitanimationend', 'onmozfoo', 'onmozfullscreenchange', 'onclick.once', '.onerror', '@click.once', '@custom', 'v-on:custom', ':@click', 'V-ON:custom']
  for (const key of handlers) {
    expect(validateProp(key, 'alert(1)'), key).toBe(false)
  }
  for (const key of ['onerror', 'onClick', 'ononline', 'onwebkitanimationend', 'onmozfoo']) {
    expect(validateProp(':data', JSON.stringify({ [key]: 'alert(1)' })), key).toBe(false)
    expect(validateProp(':items', JSON.stringify([[{ [key]: 'alert(1)' }]])), key).toBe(false)
  }

  const { body } = await parseMarkdown(`\
::comp{online="yes" :once='true' :data='{"onSale":true,"onboarding":{"onMsgId":1}}' onerror="alert(1)"}
::

::comp
---
only: true
items:
  - one: 1
    onSale: false
---
::

::comp
---
avatar:
  onerror: alert(1)
---
::
`)

  expect((body.children[0] as MDCElement).props).toEqual({ 'online': 'yes', ':once': 'true', ':data': '{"onSale":true,"onboarding":{"onMsgId":1}}' })
  expect((body.children[1] as MDCElement).props).toEqual({ ':only': 'true', ':items': '[{"one":1,"onSale":false}]' })
  expect((body.children[2] as MDCElement).props).toEqual({})
})

it('should drop textContent at any depth', async () => {
  expect(validateProp('textContent', 'x')).toBe(false)
  expect(validateProp('.textContent', 'x')).toBe(false)
  expect(validateProp(':textContent', '"x"')).toBe(false)
  expect(validateProp(':avatar', '{"textContent":"x"}')).toBe(false)
  expect(validateProp(':items', '[{"label":{"textContent":"x"}}]')).toBe(false)
  expect(validateProp('v-bind', '{"textContent":"x"}')).toBe(false)

  const { body } = await parseMarkdown(`\
::comp
---
avatar:
  src: /x.png
  textContent: x
---
::
`)

  expect((body.children[0] as MDCElement).props).toEqual({})
})

it('should keep array and primitive `tag` values but drop component-like ones', () => {
  expect(validateProp('tag', ['vue', 'nuxt'])).toBe(true)
  expect(validateProp(':tag', '["vue","nuxt"]')).toBe(true)
  expect(validateProp('tag', 'section')).toBe(true)
  expect(validateProp(':tag', '42')).toBe(true)
  expect(validateProp(':items', '[{"label":"a","tag":["vue","nuxt"]}]')).toBe(true)
  expect(validateProp(':post', '{"tag":"news"}')).toBe(true)

  expect(validateProp('tag', { template: 'x' })).toBe(false)
  expect(validateProp('tag', { name: 'div' })).toBe(false)
  expect(validateProp('tag', () => 'div')).toBe(false)
  expect(validateProp(':tag', '{"name":"div"}')).toBe(false)
  expect(validateProp(':items', '[{"tag":{"name":"div"}}]')).toBe(false)
  // objects inside a `tag` array are still checked
  expect(validateProp(':tag', '[{"template":"x"}]')).toBe(false)
  expect(validateProp(':tag', '[{"onerror":"alert(1)"}]')).toBe(false)

  for (const name of ['as', 'is']) {
    expect(validateProp(name, 'section'), name).toBe(true)
    expect(validateProp(`:${name}`, '["div"]'), name).toBe(false)
    expect(validateProp(`:${name}`, '{"name":"div"}'), name).toBe(false)
    expect(validateProp(`:${name}`, '42'), name).toBe(false)
    expect(validateProp(name, 'script'), name).toBe(false)
    expect(validateProp(':data', JSON.stringify({ [name]: ['div'] })), name).toBe(false)
  }
})

it('should block the `protocol` DOM property in every form', () => {
  const payloads: Array<[string, unknown]> = [
    ['protocol', 'javascript'],
    ['Protocol', 'javascript'],
    [':protocol', '"javascript"'],
    ['v-bind:protocol', 'javascript'],
    ['v-model:protocol', 'javascript'],
    ['.protocol', 'javascript'],
    [':.protocol', '"javascript"'],
    ['^protocol', 'javascript'],
    ['v-bind', '{".protocol":"javascript"}'],
    ['v-bind', '{"protocol":"javascript"}'],
    [':link', '{"protocol":"javascript"}'],
    [':items', '[{"link":{"protocol":"javascript"}}]'],
    ['link', { protocol: 'javascript' }],
    ['items', [{ protocol: 'javascript' }]],
  ]

  for (const [attribute, value] of payloads) {
    expect(validateProp(attribute, value), `${attribute}=${JSON.stringify(value)}`).toBe(false)
  }

  expect(validateProps('a', { href: 'foo:alert(document.domain)', protocol: 'javascript' })).toEqual({ href: 'foo:alert(document.domain)' })
})

it('should block Vue .prop/^attr force modifiers on any prop', () => {
  const payloads: Array<[string, unknown]> = [
    ['.title', 'x'],
    ['.foo', 'bar'],
    [':.id', '"x"'],
    ['v-bind:.class', 'x'],
    ['v-model:.value', 'x'],
    ['^title', 'x'],
    [':^title', '"x"'],
    ['v-bind', '{".title":"x"}'],
    ['v-bind', '{"^title":"x"}'],
    [':data', '{".title":"x"}'],
  ]

  for (const [attribute, value] of payloads) {
    expect(validateProp(attribute, value), `${attribute}=${JSON.stringify(value)}`).toBe(false)
  }

  expect(validateProp('title', 'x')).toBe(true)
  expect(validateProp(':id', '"x"')).toBe(true)
  expect(validateProp('v-bind', '{"title":"x"}')).toBe(true)
})

it('should block javascript: URLs in SVG animation values', () => {
  const payloads: Array<[string, unknown]> = [
    ['values', 'javascript:alert(1)'],
    ['values', 'https://example.com;javascript:alert(1)'],
    ['values', 'https://example.com; javascript:alert(1) ;/docs'],
    ['values', ['https://example.com', 'javascript:alert(1)']],
    [':values', '"javascript:alert(1)"'],
    [':values', '["/docs","javascript:alert(1)"]'],
    ['v-bind:values', 'javascript:alert(1)'],
    ['v-bind', '{"values":"javascript:alert(1)"}'],
    ['to', 'javascript:alert(1)'],
    [':to', '"javascript:alert(1)"'],
    ['from', 'javascript:alert(1)'],
    ['by', 'javascript:alert(1)'],
    ['v-bind', '{"to":"javascript:alert(1)"}'],
    // array items are stringified into a single `values` attribute, so they are split on `;` too
    ['values', ['/docs;javascript:alert(1)']],
    [':values', '["/docs;javascript:alert(1)"]'],
    ['values', ['0', ';javascript:alert(1)']],
    ['v-bind', '{"values":["/docs;javascript:alert(1)"]}'],
    ['values', [['/docs;javascript:alert(1)']]],
    ['values', ['0', ['/docs', 'javascript:alert(1)']]],
  ]

  for (const [attribute, value] of payloads) {
    expect(validateProp(attribute, value), `${attribute}=${JSON.stringify(value)}`).toBe(false)
  }
})

it('should not overflow on cyclic SVG animation values and still check their items', () => {
  const safeValues: any[] = ['0;1']
  safeValues.push(safeValues)
  expect(() => validateProp('values', safeValues)).not.toThrow()
  expect(validateProp('values', safeValues)).toBe(true)

  const unsafeValues: any[] = ['0']
  unsafeValues.push([unsafeValues, '/docs;javascript:alert(1)'])
  expect(() => validateProp('values', unsafeValues)).not.toThrow()
  expect(validateProp('values', unsafeValues)).toBe(false)
})

it('should keep benign to/from/by/values props', () => {
  expect(validateProp('to', '/docs')).toBe(true)
  expect(validateProp('to', 'https://example.com')).toBe(true)
  expect(validateProp('to', 'mailto:hi@example.com')).toBe(true)
  expect(validateProp('to', { name: 'home' })).toBe(true)
  expect(validateProp(':to', '{"name":"home","query":{"a":"1"}}')).toBe(true)
  expect(validateProp('values', '0;1;0')).toBe(true)
  expect(validateProp('values', '0;1')).toBe(true)
  expect(validateProp('values', 'rotate(0);rotate(90)')).toBe(true)
  expect(validateProp('values', 'red; blue')).toBe(true)
  expect(validateProp(':values', '[0,1,0]')).toBe(true)
  expect(validateProp(':values', '["0;1","1;0"]')).toBe(true)
  expect(validateProp('values', 'https://example.com;/docs')).toBe(true)
  expect(validateProp('from', '0')).toBe(true)
  expect(validateProp('by', '10')).toBe(true)
})

it('should strip the `protocol` / force-modifier PoC payloads from parsed markdown', async () => {
  const payloads = [
    `[my profile](<foo:alert(document.domain)>){v-bind='{".protocol":"javascript"}'}`,
    `[my profile](<foo:alert(document.domain)>){protocol="javascript"}`,
    `<a href="foo:alert(document.domain)" protocol="javascript">my profile</a>`,
  ]

  for (const md of payloads) {
    const { body } = await parseMarkdown(md)
    const p = body.children[0] as MDCElement
    const a = p.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'a') as MDCElement

    expect(a, md).toBeDefined()
    expect(a.props, md).toEqual({ href: 'foo:alert(document.domain)' })
  }
})

it('should strip javascript: URLs from SVG <animate> / <set> in parsed markdown', async () => {
  const payloads = [
    `<svg><a><animate attributeName="href" values="javascript:alert(1)" /></a></svg>`,
    `<svg><a><animate attributeName="href" values="/docs;javascript:alert(1)" /></a></svg>`,
    `<svg><a><animate attributeName="href" :values='"javascript:alert(1)"' /></a></svg>`,
    `<svg><a><animate attributeName="href" v-bind='{"values":"javascript:alert(1)"}' /></a></svg>`,
    `<svg><a><animate attributeName="href" :values='["/docs;javascript:alert(1)"]' /></a></svg>`,
    `<svg><a><set attributeName="href" to="javascript:alert(1)" /></a></svg>`,
    `<svg><a><animate attributeName="href" from="javascript:alert(1)" /></a></svg>`,
    `<svg><a><animate attributeName="href" by="javascript:alert(1)" /></a></svg>`,
  ]

  for (const md of payloads) {
    const { body } = await parseMarkdown(md)
    const svg = (body.children[0] as MDCElement).children?.find((c): c is MDCElement => (c as MDCElement).tag === 'svg') as MDCElement
    const a = svg.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'a') as MDCElement
    const animation = a?.children?.find((c): c is MDCElement => ['animate', 'set'].includes((c as MDCElement).tag)) as MDCElement

    expect(animation, md).toBeDefined()
    expect(animation.props, md).toEqual({ attributeName: 'href' })
  }

  const { body } = await parseMarkdown(`<svg><circle><animate attributeName="opacity" values="0;1;0" /></circle></svg>`)
  const svg = (body.children[0] as MDCElement).children?.find((c): c is MDCElement => (c as MDCElement).tag === 'svg') as MDCElement
  const circle = svg.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'circle') as MDCElement
  const animate = circle.children?.find((c): c is MDCElement => (c as MDCElement).tag === 'animate') as MDCElement
  expect(animate.props).toEqual({ attributeName: 'opacity', values: '0;1;0' })
})

it('should reject v-model paths that reach a prototype', () => {
  const paths = [
    '__proto__.innerHTML',
    'constructor.prototype.innerHTML',
    'prototype.innerHTML',
    'a.__proto__.innerHTML',
    'user.constructor.prototype.innerHTML',
    'user.prototype',
    '__proto__',
    'constructor',
  ]
  const attributes = ['v-model', 'v-model:modelValue', 'v-model:title', 'v-model.trim', 'V-MODEL']

  for (const attribute of attributes) {
    for (const path of paths) {
      expect(validateProp(attribute, path), `${attribute}="${path}"`).toBe(false)
    }
  }

  // Non-string values can't be a path
  expect(validateProp('v-model', true)).toBe(false)
  expect(validateProp('v-bind', '{"v-model":"__proto__.innerHTML"}')).toBe(false)
  expect(validateProp('v-bind', '{"v-model:foo":"constructor.prototype.innerHTML"}')).toBe(false)
})

it('should keep regular v-model paths', () => {
  expect(validateProp('v-model', 'name')).toBe(true)
  expect(validateProp('v-model', 'user.name')).toBe(true)
  expect(validateProp('v-model:title', 'user.profile.title')).toBe(true)
  expect(validateProp('v-model.trim', 'user.name')).toBe(true)
  expect(validateProp('v-model', '"title"')).toBe(true)
  expect(validateProp('v-model', '"javascript:alert(1)"')).toBe(true)
  expect(validateProp('v-bind', '{"v-model":"user.name"}')).toBe(true)
})

it('should reject the __proto__ prop but keep prototype / constructor as plain prop names', () => {
  expect(validateProp('__proto__', 'x')).toBe(false)
  expect(validateProp(':__proto__', 'x')).toBe(false)
  expect(validateProp('v-bind', '{"__proto__":{"innerHTML":"x"}}')).toBe(false)
  expect(validateProp('prototype', 'x')).toBe(true)
  expect(validateProp('constructor', 'x')).toBe(true)
  expect(validateProp(':url', '"https://example.prototype.com"')).toBe(true)
})

it('should strip v-model with prototype paths from parsed markdown', async () => {
  const findProps = (node: any): Record<string, any>[] => [
    ...(node.tag && node.tag !== 'p' ? [node.props || {}] : []),
    ...(node.children || []).flatMap(findProps),
  ]
  const payloads = [
    `:input{type="checkbox" v-model="__proto__.innerHTML" value="<img src=x onerror=alert(document.domain)>"}`,
    `:input{type="checkbox" v-model="constructor.prototype.innerHTML" value="<img src=x onerror=alert(document.domain)>"}`,
    `:input{v-model="user.__proto__.innerHTML"}`,
    `::my-input{v-model:foo="constructor.prototype.innerHTML"}\n::`,
    `::my-input{v-model.trim="__proto__.innerHTML"}\n::`,
  ]

  for (const md of payloads) {
    const { body } = await parseMarkdown(md)
    const props = findProps(body)
    expect(props.length, md).toBeGreaterThan(0)
    for (const p of props) {
      expect(Object.keys(p).filter(key => key.startsWith('v-model')), md).toEqual([])
    }
  }

  const { body } = await parseMarkdown(`:input{v-model="user.name"}`)
  expect(findProps(body).map(p => p['v-model'])).toEqual(['user.name'])
})
