import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { handleJsonRpc } from '../src/server.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const fixturePath = join(here, 'fixtures/pricing-sample.json')
const serverPath = join(here, '../src/server.mjs')

test('MCP initialize, ping, notifications, and tools/list work cleanly', async () => {
  const init = await handleJsonRpc(
    { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } },
    fixturePath
  )
  assert.equal(init.result.serverInfo.name, 'brioi-mcp-server')
  assert.equal(init.result.protocolVersion, '2025-03-26')

  const notif = await handleJsonRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, fixturePath)
  assert.equal(notif, null)

  const ping = await handleJsonRpc({ jsonrpc: '2.0', id: 2, method: 'ping' }, fixturePath)
  assert.deepEqual(ping.result, {})

  const list = await handleJsonRpc({ jsonrpc: '2.0', id: 3, method: 'tools/list' }, fixturePath)
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ['list_brioi_models', 'get_brioi_model_price', 'estimate_brioi_cost']
  )
})

test('list_brioi_models and get_brioi_model_price handle filters and missing models', async () => {
  const resp = await handleJsonRpc(
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'list_brioi_models', arguments: { category: 'video', limit: 10 } }
    },
    fixturePath
  )
  assert.equal(resp.result.isError, false)
  const payload = JSON.parse(resp.result.content[0].text)
  assert.ok(payload.totalMatched > 0)
  assert.ok(payload.models.every((m) => m.category === 'video'))

  const found = await handleJsonRpc(
    {
      jsonrpc: '2.0',
      id: 5,
      method: 'tools/call',
      params: { name: 'get_brioi_model_price', arguments: { model: 'seedance-2-5' } }
    },
    fixturePath
  )
  assert.equal(found.result.isError, false)
  const foundData = JSON.parse(found.result.content[0].text)
  assert.equal(foundData.model.id, 'seedance-2-5')
  assert.ok(foundData.apiEndpoints?.asyncVideo)

  const missing = await handleJsonRpc(
    {
      jsonrpc: '2.0',
      id: 6,
      method: 'tools/call',
      params: { name: 'get_brioi_model_price', arguments: { model: 'nonexistent-model-xyz' } }
    },
    fixturePath
  )
  assert.equal(missing.result.isError, true)
})

test('estimate_brioi_cost supports all 4 billing modes and sanitizes invalid numbers', async () => {
  const llm = await handleJsonRpc(
    {
      jsonrpc: '2.0',
      id: 7,
      method: 'tools/call',
      params: {
        name: 'estimate_brioi_cost',
        arguments: { model: 'claude-opus-5-5', inputTokens: 1_000_000, cachedInputTokens: 500_000, outputTokens: 100_000 }
      }
    },
    fixturePath
  )
  const llmData = JSON.parse(llm.result.content[0].text)
  assert.equal(llm.result.isError, false)
  assert.ok(llmData.estimatedUsd > 0)
  assert.ok(llmData.estimatedCny > 0)

  const vid = await handleJsonRpc(
    {
      jsonrpc: '2.0',
      id: 8,
      method: 'tools/call',
      params: {
        name: 'estimate_brioi_cost',
        arguments: { model: 'seedance-2-5', seconds: 60, resolution: '720p' }
      }
    },
    fixturePath
  )
  const vidData = JSON.parse(vid.result.content[0].text)
  assert.equal(vid.result.isError, false)
  assert.equal(vidData.inputs.resolution, '720p')
  assert.ok(vidData.estimatedUsd > 0)

  const img = await handleJsonRpc(
    {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'estimate_brioi_cost',
        arguments: { model: 'nano-banana-3', calls: 100, tier: '4K' }
      }
    },
    fixturePath
  )
  const imgData = JSON.parse(img.result.content[0].text)
  assert.equal(img.result.isError, false)
  assert.match(imgData.inputs.tier, /4K/i)
  assert.ok(imgData.estimatedUsd > 0)

  const capped = await handleJsonRpc(
    {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'estimate_brioi_cost',
        arguments: { model: 'gpt-image-2.6-flare', calls: 50 }
      }
    },
    fixturePath
  )
  const cappedData = JSON.parse(capped.result.content[0].text)
  assert.equal(capped.result.isError, false)
  assert.equal(cappedData.billing, 'capped_image_tokens')
  assert.ok(cappedData.estimatedFloorUsd > 0)
  assert.ok(cappedData.estimatedCapUsd >= cappedData.estimatedFloorUsd)
  assert.equal(cappedData.estimatedUsd, cappedData.estimatedCapUsd)

  const badNum = await handleJsonRpc(
    {
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: {
        name: 'estimate_brioi_cost',
        arguments: { model: 'seedance-2-5', seconds: 'not-a-number' }
      }
    },
    fixturePath
  )
  const badNumData = JSON.parse(badNum.result.content[0].text)
  assert.equal(badNum.result.isError, false)
  assert.equal(badNumData.inputs.seconds, 10)
  assert.ok(Number.isFinite(badNumData.estimatedUsd))
})

test('CLI stdio JSON-RPC entrypoint runs across Node 20+', async () => {
  const child = spawn(process.execPath, [serverPath], {
    env: { ...process.env, BRIOI_PRICING_URL: fixturePath },
    stdio: ['pipe', 'pipe', 'pipe']
  })

  const lines = []
  let stdoutBuf = ''
  child.stdout.on('data', (chunk) => {
    stdoutBuf += chunk.toString('utf8')
    const parts = stdoutBuf.split('\n')
    stdoutBuf = parts.pop() || ''
    for (const part of parts) {
      if (part.trim()) lines.push(JSON.parse(part))
    }
  })

  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} })}\n`)
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`)
  child.stdin.write(
    `${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'list_brioi_models', arguments: { limit: 3 } } })}\n`
  )
  child.stdin.end()

  await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`Server exited with code ${code}`))
    })
  })

  assert.equal(lines.length, 2)
  assert.equal(lines[0].result.serverInfo.name, 'brioi-mcp-server')
  const listPayload = JSON.parse(lines[1].result.content[0].text)
  assert.equal(listPayload.models.length, 3)
})
