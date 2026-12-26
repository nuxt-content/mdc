import fs from 'node:fs'
import { defineNuxtModule, extendViteConfig, addComponent, addComponentsDir, createResolver, addServerHandler, addTemplate, addImports, addServerImports, resolveServerVariant } from '@nuxt/kit'
import { defu } from 'defu'
import { resolve } from 'pathe'
import type { BundledLanguage } from 'shiki'
import type { ModuleOptions } from './types'
import { registerMDCSlotTransformer } from './utils/vue-mdc-slot'
import * as templates from './templates'
import { addWasmSupport } from './utils'
import type { NitroConfig } from 'nitropack'

export type * from './types'

export { defineConfig } from './config'

export const DefaultHighlightLangs: BundledLanguage[] = [
  'js',
  'jsx',
  'json',
  'ts',
  'tsx',
  'vue',
  'css',
  'html',
  'bash',
  'md',
  'mdc',
  'yaml',
]

export default defineNuxtModule<ModuleOptions>({
  meta: {
    name: '@nuxtjs/mdc',
    configKey: 'mdc',
  },
  // Default configuration options of the Nuxt module
  defaults: {
    remarkPlugins: {
      'remark-emoji': {},
    },
    rehypePlugins: {},
    highlight: false,
    headings: {
      anchorLinks: {
        h1: false,
        h2: true,
        h3: true,
        h4: true,
        h5: false,
        h6: false,
      },
    },
    keepComments: false,
    components: {
      prose: true,
      map: {},
      customElements: [],
    },
  },
  async setup(options, nuxt) {
    resolveOptions(options)

    const resolver = createResolver(import.meta.url)

    const mdc = nuxt.options.runtimeConfig.public.mdc = defu(nuxt.options.runtimeConfig.public.mdc, {
      components: {
        prose: options.components!.prose!,
        map: options.components!.map!,
        customElements: options.components?.customElements || [],
      },
      headings: options.headings!,
      highlight: options.highlight!,
    })

    if (mdc.components.customElements.length > 0 && !nuxt.options.vue.compilerOptions?.isCustomElement) {
      nuxt.options.vue.compilerOptions ||= {}
      nuxt.options.vue.compilerOptions.isCustomElement = (tag: string) => mdc.components.customElements.includes(tag)
    }

    nuxt.options.build.transpile ||= []
    nuxt.options.build.transpile.push('yaml')

    if (options.highlight) {
      // Enable unwasm for shiki
      addWasmSupport(nuxt)

      if (options.highlight?.noApiRoute !== true) {
        // Add server handlers
        addServerHandler({
          route: '/api/_mdc/highlight',
          handler: resolver.resolve('./runtime/highlighter/event-handler'),
        })
      }
      options.rehypePlugins ||= {}
      options.rehypePlugins.highlight ||= {}
      options.rehypePlugins.highlight.src ||= await resolver.resolvePath('./runtime/highlighter/rehype-nuxt')
      options.rehypePlugins.highlight.options ||= {}
      if (options.highlight.noApiRoute === true) {
        options.rehypePlugins.highlight.options.noApiRoute ??= true
      }
    }

    const nitroOptions = nuxt.options.nitro as NitroConfig
    const isNitroV3 = resolveServerVariant({ nitro2: false, nitro3: true, nuxt: false })
    const registerTemplate: typeof addTemplate = (options) => {
      const name = (options as any).filename.replace(/\.m?js$/, '')
      const alias = '#' + name
      const results = addTemplate({
        ...options as any,
        write: true, // Write to disk for Nitro to consume
      })

      nitroOptions.alias ||= {}

      nuxt.options.alias[alias] = results.dst
      nitroOptions.alias[alias] = nuxt.options.alias[alias]
      if (isNitroV3) {
        // Nitro v3 ignores `externals` and warns about it (NUXT_B9001)
        const nitroV3Options = nitroOptions as { noExternals?: boolean | (string | RegExp)[] }
        if (nitroV3Options.noExternals !== true) {
          nitroV3Options.noExternals = [...(nitroV3Options.noExternals || []), nuxt.options.alias[alias], alias]
        }
      }
      else {
        nitroOptions.externals ||= {}
        nitroOptions.externals.inline ||= []
        nitroOptions.externals.inline.push(nuxt.options.alias[alias])
        nitroOptions.externals.inline.push(alias)
      }
      return results as any
    }

    // mdc.config.ts support
    const mdcConfigs: string[] = []
    const fileConfigs: string[] = []
    for (const layer of nuxt.options._layers) {
      let path = resolve(layer.config.srcDir, 'mdc.config.ts')
      if (fs.existsSync(path)) {
        fileConfigs.push(path)
      }
      else {
        path = resolve(layer.config.srcDir, 'mdc.config.js')
        if (fs.existsSync(path)) {
          fileConfigs.push(path)
        }
      }
    }

    // Register file-based configs as a hook listener so they are included
    // whenever mdc:configSources is fired, not just from modules:done.
    nuxt.hook('mdc:configSources', (configs: string[]) => {
      for (const path of fileConfigs) {
        if (!configs.includes(path)) configs.push(path)
      }
    })

    nuxt.hook('modules:done', () => nuxt.callHook('mdc:configSources', mdcConfigs))

    registerTemplate({
      filename: 'mdc-configs.mjs',
      getContents: templates.mdcConfigs,
      options: { configs: mdcConfigs },
    })

    // Add highlighter
    const nitroPreset = nitroOptions.preset as string || process.env.NITRO_PRESET || process.env.SERVER_PRESET || ''
    const useWasmAssets = !nuxt.options.dev && (
      !!nitroOptions.experimental?.wasm
      || ['cloudflare-pages', 'cloudflare-module', 'cloudflare'].includes(nitroPreset)
    )
    registerTemplate({
      filename: 'mdc-highlighter.mjs',
      getContents: templates.mdcHighlighter,
      options: {
        shikiPath: resolver.resolve('../dist/runtime/highlighter/shiki.js'),
        options: options.highlight,
        useWasmAssets,
      },
    })

    // Add imports template
    registerTemplate({
      filename: 'mdc-imports.mjs',
      getContents: templates.mdcImports,
      options,
    })

    // Add components
    addComponent({ name: 'MDC', filePath: resolver.resolve('./runtime/components/MDC') })
    addComponent({ name: 'MDCCached', filePath: resolver.resolve('./runtime/components/MDCCached') })
    addComponent({ name: 'MDCRenderer', filePath: resolver.resolve('./runtime/components/MDCRenderer') })
    addComponent({ name: 'MDCSlot', filePath: resolver.resolve('./runtime/components/MDCSlot') })

    // Add composables
    addImports({ from: resolver.resolve('./runtime/utils/node'), name: 'flatUnwrap', as: 'unwrapSlot' })

    // Add parser
    addImports({ from: resolver.resolve('./runtime/parser'), name: 'parseMarkdown', as: 'parseMarkdown' })
    addServerImports([{ from: resolver.resolve('./runtime/parser'), name: 'parseMarkdown', as: 'parseMarkdown' }])

    // Add stringifier
    addImports({ from: resolver.resolve('./runtime/stringify'), name: 'stringifyMarkdown', as: 'stringifyMarkdown' })
    addServerImports([{ from: resolver.resolve('./runtime/stringify'), name: 'stringifyMarkdown', as: 'stringifyMarkdown' }])

    // Register prose components
    if (options.components?.prose) {
      addComponentsDir({
        path: resolver.resolve('./runtime/components/prose'),
        pathPrefix: false,
        prefix: '',
        global: true,
      })
    }

    addTemplate({
      filename: 'mdc-image-component.mjs',
      write: true,
      getContents: ({ app }) => {
        const image = app.components.find(c => c.pascalName === 'NuxtImg' && !c.filePath.includes('nuxt/dist/app') && !c.filePath.includes('nuxt-nightly/dist/app'))

        return image ? `export { default } from "${image.filePath}"` : 'export default "img"'
      },
    })

    // Update Vite optimizeDeps
    extendViteConfig((config) => {
      const include = [
        'remark-gfm', // from runtime/parser/index.ts
        'remark-emoji', // from runtime/parser/index.ts
        'remark-mdc', // from runtime/parser/index.ts
        'remark-rehype', // from runtime/parser/index.ts
        'rehype-raw', // from runtime/parser/index.ts
        'parse5', // transitive deps of rehype
        'unist-util-visit', // from runtime/highlighter/rehype.ts
        'unified', // deps by all the plugins
        'debug', // deps by many libraries but it's not an ESM
        'unified > extend', // CJS-only dependency of unified
      ]
      const exclude = [
        '@nuxtjs/mdc', // package itself, it's a build time module
      ]
      config.optimizeDeps ||= {}
      config.optimizeDeps.exclude ||= []
      config.optimizeDeps.include ||= []

      for (const pkg of include) {
        const nested = '@nuxtjs/mdc > ' + pkg
        // A shorter nested chain can resolve a different copy in the app.
        if (config.optimizeDeps.include.includes(nested) || (!pkg.includes('>') && config.optimizeDeps.include.includes(pkg))) {
          continue
        }
        config.optimizeDeps.include.push(nested)
      }

      for (const pkg of exclude) {
        if (!config.optimizeDeps.exclude.includes(pkg)) {
          config.optimizeDeps.exclude.push(pkg)
        }
      }
    })

    // Register user global components
    const _layers = [...nuxt.options._layers].reverse()
    for (const layer of _layers) {
      const srcDir = layer.config.srcDir
      const globalComponents = resolver.resolve(srcDir, 'components/mdc')
      const dirStat = await fs.promises.stat(globalComponents).catch(() => null)
      if (dirStat && dirStat.isDirectory()) {
        nuxt.hook('components:dirs', (dirs: any[]) => {
          dirs.unshift({
            path: globalComponents,
            global: true,
            pathPrefix: false,
            prefix: '',
          })
        })
      }
    }

    registerMDCSlotTransformer(resolver)
  },
})

function resolveOptions(options: ModuleOptions) {
  if (options.highlight !== false) {
    options.highlight ||= {}
    options.highlight.highlighter ||= 'shiki'
    options.highlight.theme ||= {
      default: 'github-light',
      dark: 'github-dark',
    }
    options.highlight.shikiEngine ||= 'oniguruma'
    options.highlight.langs ||= DefaultHighlightLangs

    if (options.highlight.preload) {
      options.highlight.langs.push(...options.highlight.preload as any || [])
    }
  }
}

declare module '@nuxt/schema' {
  interface NuxtHooks {
    'mdc:configSources': (configs: string[]) => void
  }

  interface PublicRuntimeConfig {
    mdc: {
      components: {
        prose: boolean
        map: Record<string, string>
        customElements: string[]
      }
      headings: ModuleOptions['headings']
      highlight: ModuleOptions['highlight']
    }
  }

  interface ConfigSchema {
    // @ts-expect-error duplicate definition
    runtimeConfig: {
      public?: {
        mdc: {
          components: {
            prose: boolean
            map: Record<string, string>
            customElements: string[]
          }
        }
        headings: ModuleOptions['headings']
      }
    }
  }
}
