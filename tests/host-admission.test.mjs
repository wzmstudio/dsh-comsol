import assert from 'node:assert/strict'
import { test } from 'node:test'
import { apply } from '../index.js'

function register(connection) {
  let route
  apply({
    // Ignore the effect that starts the real Python daemon.
    effect() {},
    inject(services, install) {
      assert.deepEqual(services, ['webServer', 'connection'])
      install({
        connection,
        effect(callback) { callback() },
        webServer: { register(value) { route = value } },
      })
    },
  })
  assert.equal(route.auth, 'required')
  return route
}

const request = { url: '/dsh-comsol/api/state', headers: {} }

function call(route, peer) {
  let status
  let error
  route.handler(request, {
    writeHead(code) { status = code },
    end(body) { error = JSON.parse(body).error },
  }, peer)
  return { status, error }
}

test('legacy host can reject a request before proxying it', () => {
  for (const status of [401, 403]) {
    const route = register({
      requestRejection(req) {
        assert.equal(req, request)
        return status
      },
    })
    assert.equal(call(route).status, status)
  }
})

test('legacy host approval lets the request reach the proxy', () => {
  const route = register({ requestRejection: () => undefined })
  assert.deepEqual(call(route), {
    status: 503,
    error: 'Preparing the local COMSOL runtime.',
  })
})

test('a peer admitted by WebServer lets the request reach the proxy', () => {
  const route = register({})
  assert.deepEqual(call(route, {}), {
    status: 503,
    error: 'Preparing the local COMSOL runtime.',
  })
})

test('without host approval the route returns an admission error', () => {
  const route = register({})
  assert.deepEqual(call(route), {
    status: 503,
    error: 'DSH request admission is unavailable.',
  })
})
