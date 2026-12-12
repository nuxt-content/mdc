import NuxtMDC from '../../../src/module'

export default defineNuxtConfig({
  modules: [NuxtMDC],
  mdc: {
    highlight: {
      noApiRoute: true,
      langs: ['js'],
    },
  },
  compatibilityDate: '2025-03-19',
})
