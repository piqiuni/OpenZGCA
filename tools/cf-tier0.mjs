#!/usr/bin/env node
/**
 * Cloudflare Tier 0 edge caching helper (zero dependencies, zero embedded secrets).
 *
 * Usage:
 *   node tools/cf-tier0.mjs plan        (or --dry-run)
 *   CF_ZONE_ID=... CF_API_TOKEN=... node tools/cf-tier0.mjs apply
 *   CF_ZONE_ID=... CF_API_TOKEN=... node tools/cf-tier0.mjs purge
 *   node tools/cf-tier0.mjs verify
 */

const MANAGED_TAG = '[openzgca-tier0]'
const host = process.env.OPENZGCA_HOST?.trim().toLowerCase() || 'openzgca.resha.top'
const origin = `https://${host}`
const zoneId = process.env.CF_ZONE_ID?.trim() || ''
const apiToken = process.env.CF_API_TOKEN?.trim() || ''

const MANAGED_RULES = [
  {
    action: 'set_cache_settings',
    action_parameters: { cache: false },
    expression: 'starts_with(http.request.uri.path, "/api/") or starts_with(http.request.uri.path, "/auth/")',
    description: `${MANAGED_TAG} Bypass cache for dynamic API and auth routes`,
    enabled: true,
  },
  {
    action: 'set_cache_settings',
    action_parameters: {
      cache: true,
      edge_ttl: { mode: 'respect_origin' },
      browser_ttl: { mode: 'respect_origin' },
    },
    expression: 'http.request.uri.path in {"/" "/index.html"}',
    description: `${MANAGED_TAG} Cache HTML shell respecting origin CDN-Cache-Control`,
    enabled: true,
  },
  {
    action: 'set_cache_settings',
    action_parameters: {
      cache: true,
      edge_ttl: { mode: 'respect_origin' },
      browser_ttl: { mode: 'respect_origin' },
    },
    expression: 'ends_with(http.request.uri.path, ".glb") and (starts_with(http.request.uri.path, "/surroundings/") or starts_with(http.request.uri.path, "/dorm/") or starts_with(http.request.uri.path, "/templates/") or starts_with(http.request.uri.path, "/desk-assets/") or starts_with(http.request.uri.path, "/walk-people/") or starts_with(http.request.uri.path, "/print/"))',
    description: `${MANAGED_TAG} Cache public 3D GLB assets respecting origin CDN-Cache-Control`,
    enabled: true,
  },
]

const ZONE_SETTINGS = {
  early_hints: 'on',
  http3: 'on',
  '0rtt': 'on',
  tiered_cache: 'smart',
}

function buildPlan() {
  return {
    host,
    phase: 'http_request_cache_settings',
    rules: MANAGED_RULES,
    zone_settings: ZONE_SETTINGS,
    purge_files: [`${origin}/`, `${origin}/index.html`],
  }
}

function requireCredentials() {
  if (!zoneId || !apiToken) {
    throw new Error('Missing CF_ZONE_ID or CF_API_TOKEN environment variable')
  }
}

async function cfRequest(path, { method = 'GET', body } = {}) {
  requireCredentials()
  const res = await fetch(`https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${apiToken}`,
      'Content-Type': 'application/json',
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok || !data?.success) {
    const detail = data?.errors?.map(e => `${e.code}: ${e.message}`).join('; ') || `HTTP ${res.status}`
    throw new Error(`Cloudflare API ${method} ${path} failed: ${detail}`)
  }
  return data.result
}

async function apply() {
  requireCredentials()
  let existingRules = []
  let rulesetId = null
  try {
    const ruleset = await cfRequest('/rulesets/phases/http_request_cache_settings/entrypoint')
    rulesetId = ruleset?.id || null
    existingRules = Array.isArray(ruleset?.rules) ? ruleset.rules : []
  } catch (err) {
    if (!/404|10003|could not find entrypoint/i.test(err.message)) throw err
  }
  const preserved = existingRules.filter(rule => !String(rule.description || '').includes(MANAGED_TAG))
  const nextRules = [...MANAGED_RULES, ...preserved].map(rule => {
    const { action, action_parameters, expression, description, enabled } = rule
    return { action, action_parameters, expression, description, enabled }
  })
  if (rulesetId) {
    await cfRequest(`/rulesets/${rulesetId}`, {
      method: 'PUT',
      body: { rules: nextRules },
    })
  } else {
    await cfRequest('/rulesets', {
      method: 'POST',
      body: {
        name: 'default',
        kind: 'zone',
        phase: 'http_request_cache_settings',
        rules: nextRules,
      },
    })
  }
  console.log(`Applied ${MANAGED_RULES.length} managed cache rules (preserved ${preserved.length} existing rules).`)
  for (const setting of ['early_hints', 'http3', '0rtt']) {
    await cfRequest(`/settings/${setting}`, {
      method: 'PATCH',
      body: { value: ZONE_SETTINGS[setting] },
    })
    console.log(`Setting ${setting} = ${ZONE_SETTINGS[setting]}`)
  }
  await cfRequest('/cache/tiered_cache_smart_routing', {
    method: 'PATCH',
    body: { value: 'on' },
  })
  console.log('Setting tiered_cache = smart (on)')
}

async function purge() {
  const files = [`${origin}/`, `${origin}/index.html`]
  await cfRequest('/purge_cache', {
    method: 'POST',
    body: { files },
  })
  console.log(`Purged edge cache for: ${files.join(', ')}`)
}

async function verify() {
  const checks = [
    { path: '/', method: 'GET', expectNoStore: false },
    { path: '/mark.svg', method: 'HEAD', expectNoStore: false },
    { path: '/surroundings/zgca-exterior-s224.glb', method: 'HEAD', expectNoStore: false },
    { path: '/api/me', method: 'GET', expectNoStore: true },
  ]
  let failed = false
  for (const item of checks) {
    const url = `${origin}${item.path}`
    const res = await fetch(url, { method: item.method, redirect: 'manual' })
    const cc = res.headers.get('cache-control') || ''
    const cfStatus = res.headers.get('cf-cache-status') || ''
    const age = res.headers.get('age') || ''
    const link = res.headers.get('link') || ''
    const okStatus = res.status >= 200 && res.status < 400
    const okCache = item.expectNoStore
      ? /\bno-store\b/i.test(cc) && !/^(HIT|REVALIDATED)$/i.test(cfStatus)
      : !/\bno-store\b/i.test(cc) && !/^(BYPASS|DYNAMIC)$/i.test(cfStatus)
    const ok = okStatus && okCache
    if (!ok) failed = true
    console.log(JSON.stringify({
      url,
      status: res.status,
      cf_cache_status: cfStatus || null,
      cache_control: cc || null,
      cdn_cache_control: res.headers.get('cdn-cache-control') || null,
      age: age || null,
      link: link || null,
      ok,
    }))
  }
  if (failed) process.exitCode = 1
}

const command = process.argv[2] || 'plan'
if (command === 'plan' || command === '--dry-run') {
  console.log(JSON.stringify(buildPlan(), null, 2))
} else if (command === 'apply') {
  await apply()
} else if (command === 'purge') {
  await purge()
} else if (command === 'verify') {
  await verify()
} else {
  console.error(`Unknown command: ${command}. Expected one of: plan, --dry-run, apply, purge, verify`)
  process.exit(2)
}
