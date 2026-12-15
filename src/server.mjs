#!/usr/bin/env node
import { readFileSync, realpathSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'

const DEFAULT_PRICING_URL = process.env.BRIOI_PRICING_URL || 'https://brioi.com/pricing/data.json'
const CACHE_TTL_MS = 5 * 60 * 1000
const SERVER_INFO = { name: 'brioi-mcp-server', version: '0.1.0' }
const SUPPORTED_PROTOCOL_VERSIONS = new Set(['2024-11-05', '2025-03-26', '2025-06-18'])
const DEFAULT_PROTOCOL_VERSION = '2024-11-05'

let cachedCatalog = null
let cachedAt = 0

function finiteNonNegative(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  const n = Number(value)
  return Number.isFinite(n) ? Math.max(0, n) : fallback
}

export async function loadPricingCatalog(source = DEFAULT_PRICING_URL) {
  const now = Date.now()
  if (cachedCatalog && source === DEFAULT_PRICING_URL && now - cachedAt < CACHE_TTL_MS) {
    return cachedCatalog
  }
  let data
  if (source.startsWith('file://') || source.startsWith('/')) {
    const p = source.startsWith('file://') ? new URL(source) : source
    data = JSON.parse(readFileSync(p, 'utf8'))
  } else {
    const res = await fetch(source, {
      headers: { 'User-Agent': `${SERVER_INFO.name}/${SERVER_INFO.version}` },
      signal: AbortSignal.timeout(15000)
    })
    if (!res.ok) throw new Error(`Failed to fetch Brioi pricing catalog: HTTP ${res.status}`)
    data = await res.json()
  }
  if (!Array.isArray(data?.models)) throw new Error('Invalid pricing catalog payload: missing models array')
  if (source === DEFAULT_PRICING_URL) {
    cachedCatalog = data
    cachedAt = now
  }
  return data
}

export function findModel(catalog, query) {
  const q = String(query || '').trim().toLowerCase()
  if (!q) return null
  return (
    catalog.models.find((m) => String(m.id || '').toLowerCase() === q) ||
    catalog.models.find((m) => String(m.name || '').toLowerCase() === q) ||
    catalog.models.find((m) => String(m.id || '').toLowerCase().includes(q) || String(m.name || '').toLowerCase().includes(q)) ||
    null
  )
}

export function listModels(catalog, { category, vendor, query, limit = 20 } = {}) {
  let rows = catalog.models
  if (category) {
    const c = String(category).trim().toLowerCase()
    rows = rows.filter((m) => String(m.category || '').toLowerCase() === c)
  }
  if (vendor) {
    const v = String(vendor).trim().toLowerCase()
    rows = rows.filter((m) => String(m.vendor || '').toLowerCase().includes(v))
  }
  if (query) {
    const q = String(query).trim().toLowerCase()
    rows = rows.filter((m) => `${m.id} ${m.name} ${m.vendor} ${m.noteEn || ''} ${m.noteZh || ''}`.toLowerCase().includes(q))
  }
  const parsedLimit = Number(limit)
  const max = Math.min(100, Math.max(1, Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.floor(parsedLimit) : 20))
  return {
    asOfDate: catalog.asOfDate,
    usdExchangeRate: catalog.usdExchangeRate,
    sourceUrl: catalog.pricingPageEn || 'https://brioi.com/en/pricing/',
    totalMatched: rows.length,
    models: rows.slice(0, max).map((m) => ({
      id: m.id,
      name: m.name,
      vendor: m.vendor,
      category: m.category,
      billing: m.billing,
      displayEn: m.displayEn,
      displayZh: m.displayZh,
      supportedProtocols: m.supportedProtocols || [],
      modelPageEn: m.modelPageEn
    }))
  }
}

export function estimateCost(catalog, params = {}) {
  const model = findModel(catalog, params.model)
  if (!model) {
    return { error: `Model "${params.model}" not found in live Brioi catalog. Call list_brioi_models first.` }
  }
  const round = (n) => Number(Number(n).toFixed(6))
  const base = {
    modelId: model.id,
    modelName: model.name,
    billing: model.billing,
    asOfDate: catalog.asOfDate,
    usdExchangeRate: catalog.usdExchangeRate,
    sourceUrl: model.modelPageEn || catalog.pricingPageEn || 'https://brioi.com/en/pricing/'
  }

  if (model.billing === 'per_million_tokens') {
    const inputTokens = finiteNonNegative(params.inputTokens, 1_000_000)
    const outputTokens = finiteNonNegative(params.outputTokens, 100_000)
    const cachedInputTokens = Math.min(inputTokens, finiteNonNegative(params.cachedInputTokens, 0))
    const uncachedInputTokens = Math.max(0, inputTokens - cachedInputTokens)
    const inUsdRate = Number(model.inputPer1MTokensUsd ?? 0)
    const outUsdRate = Number(model.outputPer1MTokensUsd ?? 0)
    const cacheUsdRate = Number(model.cacheReadPer1MTokensUsd ?? inUsdRate)
    const inCnyRate = Number(model.inputPer1MTokensCny ?? 0)
    const outCnyRate = Number(model.outputPer1MTokensCny ?? 0)
    const cacheCnyRate = Number(model.cacheReadPer1MTokensCny ?? inCnyRate)

    const estimatedUsd =
      (uncachedInputTokens / 1e6) * inUsdRate +
      (cachedInputTokens / 1e6) * cacheUsdRate +
      (outputTokens / 1e6) * outUsdRate
    const estimatedCny =
      (uncachedInputTokens / 1e6) * inCnyRate +
      (cachedInputTokens / 1e6) * cacheCnyRate +
      (outputTokens / 1e6) * outCnyRate

    return {
      ...base,
      inputs: { inputTokens, uncachedInputTokens, cachedInputTokens, outputTokens },
      ratesPer1M: {
        inputUsd: inUsdRate,
        cacheReadUsd: cacheUsdRate,
        outputUsd: outUsdRate,
        inputCny: inCnyRate,
        cacheReadCny: cacheCnyRate,
        outputCny: outCnyRate
      },
      estimatedUsd: round(estimatedUsd),
      estimatedCny: round(estimatedCny),
      note: 'Public catalog starting rates; verify exact route group in console before high-volume runs.'
    }
  }

  if (model.billing === 'per_second') {
    const seconds = finiteNonNegative(params.seconds, 10)
    const tiersUsd = model.perSecondUsd || {}
    const tiersCny = model.perSecondCny || {}
    const reqRes = params.resolution ? String(params.resolution).trim().toLowerCase() : ''
    const matchedKey =
      Object.keys(tiersUsd).find((k) => k.toLowerCase() === reqRes) ||
      Object.keys(tiersUsd).find((k) => k.toLowerCase() === '720p') ||
      Object.keys(tiersUsd)[0] ||
      'default'
    const rateUsd = Number(tiersUsd[matchedKey] ?? model.startingRateUsd ?? 0)
    const rateCny = Number(tiersCny[matchedKey] ?? model.startingRateCny ?? 0)
    return {
      ...base,
      inputs: { seconds, resolution: matchedKey },
      availableResolutions: Object.keys(tiersUsd),
      unitRateUsd: rateUsd,
      unitRateCny: rateCny,
      estimatedUsd: round(seconds * rateUsd),
      estimatedCny: round(seconds * rateCny)
    }
  }

  if (model.billing === 'per_call') {
    const calls = finiteNonNegative(params.calls, 100)
    const reqTier = params.tier ? String(params.tier).trim().toLowerCase() : ''
    const tiersUsd = Array.isArray(model.perCallTiersUsd) ? model.perCallTiersUsd : []
    const tiersCny = Array.isArray(model.perCallTiersCny) ? model.perCallTiersCny : []
    const idx = reqTier ? tiersUsd.findIndex((t) => String(t.label || '').toLowerCase().includes(reqTier)) : 0
    const safeIdx = idx >= 0 ? idx : 0
    const tierUsd = tiersUsd[safeIdx]
    const tierCny = tiersCny[safeIdx]
    const rateUsd = Number(tierUsd?.priceUsd ?? model.perCallUsd ?? 0)
    const rateCny = Number(tierCny?.priceCny ?? model.perCallCny ?? 0)
    return {
      ...base,
      inputs: { calls, tier: tierUsd?.label || 'default' },
      availableTiers: tiersUsd.map((t) => t.label),
      unitRateUsd: rateUsd,
      unitRateCny: rateCny,
      estimatedUsd: round(calls * rateUsd),
      estimatedCny: round(calls * rateCny)
    }
  }

  if (model.billing === 'capped_image_tokens') {
    const calls = finiteNonNegative(params.calls, 100)
    const floorUsd = Number(model.outputFloorPerRequestUsd ?? 0)
    const capUsd = Number(model.capPerImageUsd ?? floorUsd)
    const floorCny = Number(model.outputFloorPerRequestCny ?? 0)
    const capCny = Number(model.capPerImageCny ?? floorCny)
    return {
      ...base,
      inputs: { calls },
      floorPerImageUsd: floorUsd,
      capPerImageUsd: capUsd,
      floorPerImageCny: floorCny,
      capPerImageCny: capCny,
      minimumOutputTokensPerRequest: model.minimumOutputTokensPerRequest ?? null,
      ratesPer1MTokensUsd: model.ratesPer1MTokensUsd || null,
      ratesPer1MTokensCny: model.ratesPer1MTokensCny || null,
      estimatedFloorUsd: round(calls * floorUsd),
      estimatedCapUsd: round(calls * capUsd),
      estimatedFloorCny: round(calls * floorCny),
      estimatedCapCny: round(calls * capCny),
      estimatedUsd: round(calls * capUsd),
      estimatedCny: round(calls * capCny),
      note: 'Capped image token billing: estimatedUsd/estimatedCny reflect worst-case per-image cap; actual cost falls between estimatedFloor and estimatedCap.'
    }
  }

  return { ...base, error: `Unsupported billing mode: ${model.billing}` }
}

export const TOOLS = [
  {
    name: 'list_brioi_models',
    description: 'List live AI models and public USD/CNY rates from Brioi (LLMs, video, image, multimodal). Filter by category, vendor, or keyword.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: ['language', 'video', 'image', 'multimodal'], description: 'Model modality category' },
        vendor: { type: 'string', description: 'Vendor filter (e.g. Anthropic, OpenAI, Google, ByteDance, Kuaishou, Alibaba, DeepSeek)' },
        query: { type: 'string', description: 'Substring search across model ID, name, and notes' },
        limit: { type: 'number', description: 'Maximum models to return (1-100, default 20)' }
      }
    }
  },
  {
    name: 'get_brioi_model_price',
    description: 'Get full live pricing tiers, supported API protocols, official vendor reference prices, and documentation links for one Brioi model.',
    inputSchema: {
      type: 'object',
      required: ['model'],
      properties: {
        model: { type: 'string', description: 'Model ID or name (e.g. claude-sonnet-5-5, seedance-2-5, nano-banana-3, gpt-image-2.6-flare)' }
      }
    }
  },
  {
    name: 'estimate_brioi_cost',
    description: 'Estimate USD and CNY API cost for token, per-second video/audio, per-call image, or capped image-token workloads using live Brioi public rates.',
    inputSchema: {
      type: 'object',
      required: ['model'],
      properties: {
        model: { type: 'string', description: 'Model ID or name' },
        inputTokens: { type: 'number', description: 'Total input tokens for LLM estimation (default 1,000,000)' },
        cachedInputTokens: { type: 'number', description: 'Cached prompt input tokens included within inputTokens (default 0)' },
        outputTokens: { type: 'number', description: 'Output tokens for LLM estimation (default 100,000)' },
        seconds: { type: 'number', description: 'Generated duration in seconds for per-second video/audio models (default 10)' },
        resolution: { type: 'string', description: 'Video resolution tier (e.g. 480p, 720p, 1080p, 4k)' },
        calls: { type: 'number', description: 'Number of generations for per-call or capped-image-token models (default 100)' },
        tier: { type: 'string', description: 'Image tier label substring (e.g. 1K, 2K, 4K, 8K)' }
      }
    }
  }
]

export async function handleJsonRpc(msg, catalogSource = DEFAULT_PRICING_URL) {
  if (!msg || typeof msg !== 'object') return null
  const { id, method, params } = msg
  if (typeof method === 'string' && method.startsWith('notifications/')) return null

  try {
    if (method === 'initialize') {
      const requested = typeof params?.protocolVersion === 'string' ? params.protocolVersion : ''
      const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.has(requested) ? requested : DEFAULT_PROTOCOL_VERSION
      return {
        jsonrpc: '2.0',
        id,
        result: {
          protocolVersion,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO
        }
      }
    }
    if (method === 'ping') {
      return { jsonrpc: '2.0', id, result: {} }
    }
    if (method === 'tools/list') {
      return { jsonrpc: '2.0', id, result: { tools: TOOLS } }
    }
    if (method === 'tools/call') {
      const toolName = params?.name
      const toolArgs = params?.arguments || {}
      const catalog = await loadPricingCatalog(catalogSource)
      let payload
      if (toolName === 'list_brioi_models') {
        payload = listModels(catalog, toolArgs)
      } else if (toolName === 'get_brioi_model_price') {
        const model = findModel(catalog, toolArgs.model)
        payload = model
          ? { asOfDate: catalog.asOfDate, usdExchangeRate: catalog.usdExchangeRate, apiEndpoints: catalog.apiEndpoints, model }
          : { error: `Model "${toolArgs.model}" not found. Call list_brioi_models to browse available IDs.` }
      } else if (toolName === 'estimate_brioi_cost') {
        payload = estimateCost(catalog, toolArgs)
      } else {
        return { jsonrpc: '2.0', id, error: { code: -32601, message: `Unknown tool: ${toolName}` } }
      }
      return {
        jsonrpc: '2.0',
        id,
        result: {
          content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }],
          isError: Boolean(payload?.error)
        }
      }
    }
    if (id === undefined) return null
    return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } }
  } catch (err) {
    if (id === undefined) return null
    return { jsonrpc: '2.0', id, error: { code: -32000, message: err instanceof Error ? err.message : String(err) } }
  }
}

function isExecutedDirectly() {
  if (!process.argv[1]) return false
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])
  } catch {
    return false
  }
}

if (isExecutedDirectly()) {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })
  rl.on('line', async (line) => {
    const trimmed = line.trim()
    if (!trimmed) return
    let parsed
    try {
      parsed = JSON.parse(trimmed)
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } })}\n`)
      return
    }
    const resp = await handleJsonRpc(parsed)
    if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`)
  })
}
