'use strict'

// Runtime evidence is useful for diagnosis, but must not persist credentials.
function sanitize(value, secrets = []) {
  const secretValues = secrets.filter(secret => typeof secret === 'string' && secret.length >= 8)
  function clean(item) {
    if (typeof item === 'string') {
      let result = item
      for (const secret of secretValues) result = result.split(secret).join('[REDACTED]')
      return result.replace(/\bBearer\s+\S+/gi, 'Bearer [REDACTED]')
        .replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]')
    }
    if (Array.isArray(item)) return item.map(clean)
    if (!item || typeof item !== 'object') return item
    return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key,
      /^(?:ai[-_]?)?(?:api[-_]?key|authorization|password|access[-_]?token|secret)$/i.test(key) ? '[REDACTED]' : clean(entry)]))
  }
  return clean(value)
}
module.exports = { sanitize }
