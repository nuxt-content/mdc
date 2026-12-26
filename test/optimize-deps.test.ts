import { copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire, findPackageJSON } from 'node:module'
import { tmpdir } from 'node:os'
import { loadNuxt } from 'nuxt'
import { join, normalize } from 'pathe'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createViteServer } from 'vitest/node'
import mdc from '../src/module'

const require = createRequire(import.meta.url)
const extendId = '@nuxtjs/mdc > unified > extend'

function prefixWithContent(id: string) {
  return id.replace(/^@nuxtjs\/mdc > /, '@nuxt/content > $&')
}

function createPackage(parent: string, name: string) {
  const dir = join(parent, 'node_modules', name)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name }))
  return dir
}

async function getOptimizeDeps(include: string[] = [], exclude: string[] = []) {
  const nuxt = await loadNuxt({ ready: false, overrides: { dev: true } })
  try {
    expect(nuxt.options.dev).toBe(true)
    await nuxt.runWithContext(() => mdc({}, nuxt))
    const config = { vue: { template: { compilerOptions: {} } }, optimizeDeps: { include, exclude } }
    await nuxt.callHook('vite:extend', { nuxt, config })
    return config.optimizeDeps
  }
  finally {
    await nuxt.close()
  }
}

describe('Vite dependency optimization', () => {
  it('includes the parser dependencies and excludes the module', async () => {
    const { include, exclude } = await getOptimizeDeps()
    expect(include).toEqual([
      '@nuxtjs/mdc > remark-gfm',
      '@nuxtjs/mdc > remark-emoji',
      '@nuxtjs/mdc > remark-mdc',
      '@nuxtjs/mdc > remark-rehype',
      '@nuxtjs/mdc > rehype-raw',
      '@nuxtjs/mdc > parse5',
      '@nuxtjs/mdc > unist-util-visit',
      '@nuxtjs/mdc > unified',
      '@nuxtjs/mdc > debug',
      extendId,
    ])
    expect(include).not.toContain('@nuxtjs/mdc > extend')
    expect(exclude).toEqual(['@nuxtjs/mdc'])
  })

  it('only follows declared dependencies even when packages are hoisted', async () => {
    const { include } = await getOptimizeDeps()
    for (const id of include) {
      const [name, ...dependencies] = id.split(' > ')
      let manifest = require.resolve('../package.json')
      expect(name).toBe(require(manifest).name)
      for (const dependency of dependencies) {
        expect(Object.keys(require(manifest).dependencies), id).toContain(dependency)
        manifest = realpathSync(findPackageJSON(dependency, manifest)!)
      }
    }
  })

  it('skips exact matches for direct dependencies and fully qualified chains', async () => {
    const { include, exclude } = await getOptimizeDeps(['remark-gfm', extendId], ['@nuxtjs/mdc'])
    expect(include).toHaveLength(10)
    expect(include.filter(id => id.endsWith('remark-gfm'))).toEqual(['remark-gfm'])
    expect(include.filter(id => id === extendId)).toEqual([extendId])
    expect(exclude).toEqual(['@nuxtjs/mdc'])
  })

  it.each([
    [extendId + ' ', extendId],
    [' debug ', '@nuxtjs/mdc > debug'],
    ['@nuxtjs/mdc>unified>extend', extendId],
    ['@nuxtjs/mdc  >  unified  >  extend', extendId],
    ['@nuxtjs/mdc\t>\tunified\t>\textend', extendId],
  ])('keeps a canonical key for prefix rewriting when the app lists "%s"', async (existing, canonical) => {
    const { include } = await getOptimizeDeps([existing])
    expect(include).toContain(existing)
    expect(include).toContain(canonical)
    expect(include.map(prefixWithContent)).toContain('@nuxt/content > ' + canonical)
  })

  it.each(['extend', 'unified > extend'])('still includes the MDC copy when the app lists %s', async (existing) => {
    const { include } = await getOptimizeDeps([existing])
    expect(include).toContain(existing)
    expect(include).toContain(extendId)
  })

  it.each([
    ['', extendId + ' '],
    ['@nuxt/content > ', '@nuxtjs/mdc>unified>extend'],
  ])('resolves the Vite chain %s@nuxtjs/mdc > unified > extend to the nested copy', async (prefix, existing) => {
    const root = mkdtempSync(join(tmpdir(), 'mdc-vite-'))
    onTestFinished(() => rmSync(root, { recursive: true, force: true }))
    const { include } = await getOptimizeDeps([existing])
    const nested = include.filter(id => id.includes('extend')).map(id => prefix ? prefixWithContent(id) : id)
    const broken = prefix + '@nuxtjs/mdc > extend'
    const parent = prefix ? createPackage(root, '@nuxt/content') : root
    const mdcDir = createPackage(parent, '@nuxtjs/mdc')
    const unifiedDir = createPackage(mdcDir, 'unified')
    const importer = join(unifiedDir, 'index.js')
    writeFileSync(importer, 'import extend from "extend"')
    const entry = join(createPackage(unifiedDir, 'extend'), 'index.js')
    copyFileSync(createRequire(require.resolve('unified')).resolve('extend'), entry)

    const server = await createViteServer({
      root,
      cacheDir: join(root, '.vite'),
      configFile: false,
      logLevel: 'silent',
      server: { middlewareMode: true, watch: null, ws: false },
      optimizeDeps: { noDiscovery: true, include: [...nested, broken] },
    })
    onTestFinished(() => server.close())
    const client = server.environments.client
    const { optimized } = client.depsOptimizer!.metadata
    const dependency = optimized[prefix + extendId]
    const nestedEntry = normalize(realpathSync(entry))
    expect(dependency?.src).toBe(nestedEntry)
    expect(optimized[broken]?.src).not.toBe(nestedEntry)
    const resolved = await client.pluginContainer.resolveId('extend', importer)
    expect(resolved?.id.split('?')[0]).toBe(dependency?.file)
    const bare = await client.pluginContainer.resolveId('extend')
    expect([nestedEntry, dependency?.file]).not.toContain(bare?.id.split('?')[0])
  })
})
