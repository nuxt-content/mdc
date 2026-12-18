import { unsafePathKeys } from '../parser/utils/props'

/**
 * Pick keys from an object
 */
export function pick(obj: Record<string, any>, keys: string[]) {
  return keys.reduce((acc, key) => {
    const value = get(obj, key)
    // `get` never resolves `__proto__`, `constructor` or `prototype`, so they are never assigned to `acc`
    if (value !== undefined) {
      acc[key] = value
    }
    return acc
  }, {} as Record<string, any>)
}

/**
 * Get value from object by key with dot notation
 */
function get(obj: Record<string, any>, key: string) {
  return key.split('.').reduce((acc: any, k) => {
    if (!acc || typeof acc !== 'object' || unsafePathKeys.has(k) || !Object.prototype.hasOwnProperty.call(acc, k)) {
      return undefined
    }
    return acc[k]
  }, obj)
}
