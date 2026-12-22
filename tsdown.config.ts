import { clientBundle } from './build/tsdown.client.ts'

// Host code runs from lib/index.js (tsc). Build only this plugin's browser half
// with the vendored DSH closure-factory preset.
export default clientBundle(import.meta.dirname, [])({})
  .filter(config => config.name === '@trisetide/vicissitude-plume/client')
