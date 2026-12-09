import { resolveServerVariant, useNitro } from '@nuxt/kit'
import type { Nuxt } from '@nuxt/schema'
import type { Nitro } from 'nitropack'

export function addWasmSupport(nuxt: Nuxt) {
  // Nitro v3 already loads `.wasm` with its own unwasm plugin, and a second one breaks the import
  if (resolveServerVariant({ nitro2: false, nitro3: true, nuxt: false })) {
    return
  }

  nuxt.hook('ready', () => {
    // `useNitro()` returns a fallback type unless a server builder registers its types
    const nitro = useNitro() as unknown as Nitro
    const _addWasmSupport = (_nitro: Nitro) => {
      if (nitro.options.experimental?.wasm) {
        return
      }
      _nitro.options.externals = _nitro.options.externals || {}
      _nitro.options.externals.inline = _nitro.options.externals.inline || []
      _nitro.options.externals.inline.push(id => id.endsWith('.wasm'))
      _nitro.hooks.hook('rollup:before', async (_, rollupConfig) => {
        const { rollup: unwasm } = await import('unwasm/plugin')
        rollupConfig.plugins = rollupConfig.plugins || []
        ;(rollupConfig.plugins as any[]).push(
          unwasm({
            ...(_nitro.options.wasm as any),
          }),
        )
      })
    }
    _addWasmSupport(nitro)
    nitro.hooks.hook('prerender:init', (prerenderer) => {
      _addWasmSupport(prerenderer)
    })
  })
}
