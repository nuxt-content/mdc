import { fileURLToPath } from 'node:url'
import { describe, it, expect } from 'vitest'
import { setup, $fetch } from '@nuxt/test-utils'

describe('ssr', async () => {
  await setup({
    rootDir: fileURLToPath(new URL('./fixtures/basic', import.meta.url)),
    server: true,
  })

  it('render vue component from component-map', async () => {
    const html = await $fetch('/component-map/vue-component')

    expect(html).toContain('[Custom Paragraph]')
    expect(html).toContain('Sample paragraph')
  })

  it('render component (by it\'s name) from component-map', async () => {
    const html = await $fetch('/component-map/component-name')

    expect(html).toContain('[Global Paragraph]')
    expect(html).toContain('Sample paragraph')
  })

  it('respects mdc.components.customElements at MDC runtime', async () => {
    const res = await $fetch('/api/is-custom-element', { query: { tag: 'x-foo' } }) as any
    expect(res).toEqual({ tag: 'x-foo', isCustomElement: true })

    const res2 = await $fetch('/api/is-custom-element', { query: { tag: 'div' } }) as any
    expect(res2).toEqual({ tag: 'div', isCustomElement: false })
  })

  describe('root component from frontmatter', () => {
    const render = async (frontmatter: string) => {
      const html = await $fetch<string>('/xss/root-component', { query: { md: `---\n${frontmatter}\n---\n\nroot content` } })
      // only the rendered markup; the payload legitimately appears (escaped) in the serialized `__NUXT_DATA__`
      return html.slice(html.indexOf('id="root-component"'), html.indexOf('<div id="teleports"'))
    }

    it('replaces dangerous root tags with div and strips unsafe props', async () => {
      const html = await render('component:\n  name: iframe\n  props:\n    srcdoc: "<script>alert(1)</script>"')
      expect(html).not.toContain('<iframe')
      expect(html).not.toContain('srcdoc')
      expect(html).toContain('root content')
    })

    it('blocks script root tag', async () => {
      const html = await render('component:\n  name: script\n  props:\n    src: "https://evil.example/x.js"')
      expect(html).not.toContain('<script src')
      expect(html).toContain('root content')
    })

    it('strips innerHTML from root props', async () => {
      const html = await render('component:\n  name: div\n  props:\n    innerHTML: "<img src=x onerror=alert(1)>"\n    .innerHTML: "<img src=x onerror=alert(2)>"')
      expect(html).not.toContain('onerror')
      expect(html).toContain('root content')
    })

    it('rejects malformed root tag names', async () => {
      const html = await render('component:\n  name: "div><img src=x onerror=alert(1)"')
      expect(html).not.toContain('onerror')
      expect(html).toContain('root content')
    })

    it('keeps safe root tags and props', async () => {
      const html = await render('component:\n  name: section\n  props:\n    id: safe-root')
      expect(html).toMatch(/<section[^>]*id="safe-root"/)
    })
  })

  describe('component-like prop values', () => {
    const template = '<b>{{ 7 * 191 }}</b>'
    const render = async (md: string) => {
      const html = await $fetch<string>('/xss/root-component', { query: { md } })
      return html.slice(html.indexOf('id="root-component"'), html.indexOf('<div id="teleports"'))
    }

    it.each(['as', 'is', 'tag'])('does not compile a `template` object bound to `%s`', async (prop) => {
      const html = await render(`::poly{:${prop}='{"template":"${template}"}'}\n::`)
      expect(html).toContain('>poly<')
      expect(html).not.toContain('1337')
    })

    it('does not compile a nested `extends` component object', async () => {
      const html = await render(`::poly-icon{:icon='{"extends":{"template":"${template}"}}'}\n::`)
      expect(html).toContain('icon')
      expect(html).not.toContain('1337')
    })

    it('does not render a forged VNode object', async () => {
      const vnode = '{"__v_isVNode":true,"type":"script","props":{"innerHTML":"globalThis.__MDC_XSS__=1"},"shapeFlag":1}'
      const html = await render(`::poly-icon{:icon='${vnode}'}\n::`)
      expect(html).toContain('icon')
      expect(html).not.toContain('__MDC_XSS__')
    })

    it('does not compile a component object from YAML props', async () => {
      const html = await render(`::poly-icon\n---\nicon:\n  extends:\n    template: "${template}"\n---\n::`)
      expect(html).not.toContain('1337')
    })

    it('does not compile a component object spread with `v-bind`', async () => {
      const html = await render(`::poly{v-bind='{"as":{"template":"${template}"}}'}\n::`)
      expect(html).toContain('>poly<')
      expect(html).not.toContain('1337')
    })

    it('does not compile a component object bound from frontmatter', async () => {
      const html = await render(`---\npayload:\n  template: "${template}"\n---\n\n::poly{:as="payload"}\n::`)
      expect(html).toContain('>poly<')
      expect(html).not.toContain('1337')
    })

    it('does not compile a root component object from frontmatter', async () => {
      const html = await render(`---\ncomponent:\n  template: "${template}"\n---\n\nroot content`)
      expect(html).toContain('root content')
      expect(html).not.toContain('1337')
    })

    it('does not compile a component object mapped in frontmatter', async () => {
      const html = await render(`---\nmdc:\n  components:\n    p:\n      template: "${template}"\n---\n\nroot content`)
      expect(html).toContain('root content')
      expect(html).not.toContain('1337')
    })

    it('does not render an `as` that is not a plain tag name or runs code', async () => {
      for (const markdown of ['::poly{as="img src=x onerror=alert(1)"}\n::', '::poly{as="iframe" srcdoc="<script>alert(1)</script>"}\n::', '::poly{:as=\'"object"\'}\n::']) {
        const html = await render(markdown)
        expect(html).toContain('>poly<')
        expect(html).not.toMatch(/onerror|<iframe|<object/)
      }
    })

    it('keeps string tags', async () => {
      expect(await render('::poly{as="section"}\n::')).toContain('<section>poly</section>')
      expect(await render('::poly{:as=\'"article"\'}\n::')).toContain('<article>poly</article>')
    })

    it('keeps object and array data props', async () => {
      const html = await render('::poly-items{:items=\'[{"label":"a"}]\' :options=\'{"k":"v"}\'}\n::')
      expect(html).toContain('<li>a</li>')
      expect(html).toContain('data-options="{&quot;k&quot;:&quot;v&quot;}"')
    })
  })

  describe('object props spread onto elements', () => {
    const render = async (md: string) => {
      const html = await $fetch<string>('/xss/root-component', { query: { md } })
      return html.slice(html.indexOf('id="root-component"'), html.indexOf('<div id="teleports"'))
    }

    const expectSafe = (html: string) => {
      expect(html).toContain('class="spread-avatar"')
      expect(html).not.toContain('onerror')
      expect(html).not.toContain('innerHTML')
      expect(html).not.toContain('<b>x</b>')
      expect(html).not.toContain('javascript:')
    }

    it('drops unsafe nested keys from inline bound JSON', async () => {
      expectSafe(await render(`::spread-avatar{:avatar='{"src":"x","onerror":"alert(1)"}'}\n::`))
      expectSafe(await render(`::spread-avatar{:avatar='{"src":"x","innerHTML":"<b>x</b>"}'}\n::`))
      expectSafe(await render(`::spread-avatar{:items='[{"href":"javascript:alert(1)"}]'}\n::`))
      expectSafe(await render(`::spread-avatar{v-bind='{"avatar":{"src":"javascript:alert(1)"}}'}\n::`))
    })

    it('drops unsafe nested keys from YAML props', async () => {
      expectSafe(await render('::spread-avatar\n---\navatar:\n  src: x\n  onerror: alert(1)\nitems:\n  - href: "javascript:alert(1)"\n---\n::'))
    })

    it('drops unsafe nested keys from frontmatter-resolved objects', async () => {
      expectSafe(await render('---\nbad:\n  src: x\n  onerror: alert(1)\n  innerHTML: "<b>x</b>"\nlinks:\n  - href: "javascript:alert(1)"\n---\n\n::spread-avatar{:avatar="bad" :items="links"}\n::'))
    })

    it('drops nested textContent and keeps benign `on*` data keys', async () => {
      const unsafe = await render(`::spread-avatar{:items='[{"href":"/docs","textContent":"replaced"}]'}\n::`)
      expect(unsafe).toContain('class="spread-avatar"')
      expect(unsafe).not.toContain('replaced')
      expect(unsafe).not.toContain('href="/docs"')

      const benign = await render(`::spread-avatar{:avatar='{"src":"/x.png","online":"yes","data-once":"1"}'}\n::`)
      expect(benign).toMatch(/<img[^>]*src="\/x.png"[^>]*online="yes"/)
    })

    it('keeps safe nested props', async () => {
      const inline = await render(`::spread-avatar{:avatar='{"src":"/x.png","alt":"ok"}' :items='[{"href":"/docs"}]'}\n::`)
      expect(inline).toMatch(/<img[^>]*src="\/x.png"[^>]*alt="ok"/)
      expect(inline).toContain('href="/docs"')

      const yaml = await render('::spread-avatar\n---\navatar:\n  src: /y.png\n  alt: yaml\n---\n::')
      expect(yaml).toMatch(/<img[^>]*src="\/y.png"[^>]*alt="yaml"/)

      const resolved = await render('---\ngood:\n  src: /z.png\n  alt: fm\n---\n\n::spread-avatar{:avatar="good"}\n::')
      expect(resolved).toMatch(/<img[^>]*src="\/z.png"[^>]*alt="fm"/)
    })
  })

  describe('anchor protocol and force-modifier props', () => {
    const render = async (md: string) => {
      const html = await $fetch<string>('/xss/root-component', { query: { md } })
      return html.slice(html.indexOf('id="root-component"'), html.indexOf('<div id="teleports"'))
    }

    it('drops `protocol` / `.protocol` from links', async () => {
      const payloads = [
        `[my profile](<foo:alert(document.domain)>){v-bind='{".protocol":"javascript"}'}`,
        `[my profile](<foo:alert(document.domain)>){protocol="javascript"}`,
        `<a href="foo:alert(document.domain)" protocol="javascript">my profile</a>`,
        `---\nlink:\n  .protocol: javascript\n  protocol: javascript\n---\n\n[my profile](<foo:alert(document.domain)>){v-bind="link"}`,
      ]
      for (const md of payloads) {
        const html = await render(md)
        expect(html, md).toContain('href="foo:alert(document.domain)"')
        expect(html, md).not.toContain('protocol')
        expect(html, md).not.toContain('javascript')
      }
    })
  })

  describe('SVG animation URLs', () => {
    const render = async (md: string) => {
      const html = await $fetch<string>('/xss/root-component', { query: { md } })
      return html.slice(html.indexOf('id="root-component"'), html.indexOf('<div id="teleports"'))
    }

    it('drops javascript: URLs from <animate> / <set> inside a plain SVG link', async () => {
      const html = await render(`---\nmdc:\n  components:\n    a: a\n---\n\n<svg><a><animate attributeName="href" values="javascript:alert(1)" /><set attributeName="href" to="javascript:alert(1)" /><text>click</text></a></svg>`)
      expect(html).toContain('click')
      expect(html).toContain('attributeName="href"')
      expect(html).not.toContain('javascript')
    })

    // Vue's server renderer skips array attribute values, but the client stringifies them (`setAttribute`), so they must
    // still be dropped before rendering
    it('drops array-wrapped `;`-separated javascript: URLs from <animate> values', async () => {
      const frontmatter = `mdc:\n  components:\n    a: a\nvals:\n  - "/docs;javascript:alert(1)"\nanim:\n  values:\n    - "/docs;javascript:alert(1)"\n`
      const payloads = [
        `<animate attributeName="href" :values='["/docs;javascript:alert(1)"]' />`,
        `<animate attributeName="href" :values="vals" />`,
        `<animate attributeName="href" v-bind="anim" />`,
      ]

      for (const animate of payloads) {
        const md = `---\n${frontmatter}---\n\n<svg><a>${animate}<text>click</text></a></svg>`
        const html = await render(md)
        expect(html, md).toContain('click')
        expect(html, md).toContain('attributeName="href"')
        expect(html, md).not.toContain('javascript')
      }
    })
  })

  describe('boolean `download` attribute', () => {
    const render = async (md: string) => {
      const html = await $fetch<string>('/xss/root-component', { query: { md } })
      return html.slice(html.indexOf('id="root-component"'), html.indexOf('<div id="teleports"'))
    }

    it('does not turn a `download` without a value into the file name `true`', async () => {
      const payloads = [
        '[sample](/sample.pdf){download}',
        '[sample](/sample.pdf){:download="true"}',
        '<a href="/sample.pdf" download>sample</a>',
      ]
      for (const md of payloads) {
        const html = await render(md)
        expect(html, md).toMatch(/<a[^>]* download(?:=""|[ >])/)
        expect(html, md).not.toContain('download="true"')
      }
    })

    it('keeps a `download` file name', async () => {
      expect(await render('[sample](/sample.pdf){download="report.pdf"}')).toContain('download="report.pdf"')
    })
  })

  describe('props resolved from document data', () => {
    const render = async () => {
      const html = await $fetch<string>('/xss/resolved-props')
      // only the rendered markup; the document data legitimately appears (escaped) in the serialized `__NUXT_DATA__`
      return html.slice(html.indexOf('id="resolved-props"'), html.indexOf('<div id="teleports"'))
    }

    it('re-validates values bound from frontmatter and keeps safe ones', async () => {
      const html = await render()

      expect(html).not.toContain('onerror=alert')
      expect(html).not.toContain('javascript:alert')
      expect(html).toContain('title="ok"')
      expect(html).toContain('xlink:href="/safe/path"')
    })
  })

  describe('v-model paths', () => {
    const slice = (html: string, id: string) => html.slice(html.indexOf(`id="${id}"`), html.indexOf('<div id="teleports"'))
    const renderRaw = async (path: string) => slice(await $fetch<string>('/xss/model-path', { query: { path } }), 'model-path')
    const renderMd = async (md: string) => slice(await $fetch<string>('/xss/root-component', { query: { md } }), 'root-component')

    const unsafePaths = [
      '__proto__.innerHTML',
      'constructor.prototype.innerHTML',
      'user.__proto__.innerHTML',
      'user.constructor.prototype.innerHTML',
    ]
    // Plain keys, but inherited: nothing is ever written through them
    const inheritedPaths = ['toString.polluted', 'user.toString.polluted']

    it('never attaches a handler for a path reaching a prototype, nor pollutes Object.prototype', async () => {
      for (const path of [...unsafePaths, ...inheritedPaths]) {
        // The raw AST skips the parser: the renderer must reject the path itself
        const html = await renderRaw(path)
        expect(html, path).toContain('class="model-probe"')
        if (unsafePaths.includes(path)) {
          expect(html, path).toContain('data-has-handler="false"')
        }
        expect(html, path).toContain('data-polluted="false"')
        expect(html, path).toContain('data-title="orig"')
        expect(html, path).toContain('data-user-name="orig-name"')
        expect(html, path).not.toContain('onerror')
        expect(html, path).not.toContain('<img')
      }

      // The endpoint stays clean for the requests that follow
      expect(await renderRaw('title')).toContain('data-polluted="false"')
    })

    it('strips unsafe paths from parsed markdown', async () => {
      for (const path of [...unsafePaths, ...inheritedPaths]) {
        const html = await renderMd(`::model-probe{v-model="${path}"}\n::\n\n::model-result\n::\n\n::div\n#title\nafter\n::`)
        if (unsafePaths.includes(path)) {
          expect(html, path).toContain('data-has-handler="false"')
        }
        expect(html, path).toContain('data-polluted="false"')
        expect(html, path).not.toContain('onerror')
      }
    })

    it('keeps v-model working for regular paths', async () => {
      const title = await renderRaw('title')
      expect(title).toContain('data-has-handler="true"')
      expect(title).toContain('data-title="&lt;img src=x onerror=alert(document.domain)&gt;"')
      expect(title).toContain('data-user-name="orig-name"')
      expect(title).not.toContain('<img')

      const name = await renderRaw('user.name')
      expect(name).toContain('data-has-handler="true"')
      expect(name).toContain('data-title="orig"')
      expect(name).toContain('data-user-name="&lt;img src=x onerror=alert(document.domain)&gt;"')
      expect(name).not.toContain('<img')

      const parsed = await renderMd('---\ntitle: hi\n---\n\n::model-probe{v-model="title"}\n::')
      expect(parsed).toContain('data-has-handler="true"')
    })

    it('does not resolve prototype properties in bindings, props and v-bind', async () => {
      const md = [
        '---',
        'user:',
        '  name: ok',
        '---',
        '',
        '::model-result{:a="constructor.name" :b="__proto__" :url=\'"https://example.prototype.com"\'}',
        '::',
        '',
        '::model-result{v-bind="constructor.prototype"}',
        '::',
        '',
        '[{{ constructor.name }}][{{ __proto__.toString }}][{{ user.constructor.name }}][{{ user.name }}]',
      ].join('\n')
      const html = await renderMd(md)

      // Unresolved paths fall back to the literal, never to the prototype's value
      expect(html).toContain('data-a="constructor.name"')
      expect(html).toContain('data-b="__proto__"')
      expect(html).toContain('data-b-type="string"')
      // JSON string literals that contain `.prototype.` keep working
      expect(html).toContain('data-url="https://example.prototype.com"')
      expect(html).toContain('[][][]<span>ok</span>')
      expect(html).not.toContain('function')
      expect(html).not.toContain('[object')
    })
  })
})
