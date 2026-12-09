// Node test environment (real fetch Request/Response for API routes) with a bare `window`
// so the shared jest.setup.js can still define its wallet mocks.
const NodeEnvironment = require('jest-environment-node').TestEnvironment

class NodeWindowEnvironment extends NodeEnvironment {
  async setup() {
    await super.setup()
    this.global.window = this.global
    // Chain constants read the saved network at import time.
    Object.defineProperty(this.global, 'localStorage', {
      value: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
      configurable: true,
    })
  }
}

module.exports = NodeWindowEnvironment
