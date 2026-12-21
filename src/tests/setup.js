import { afterAll, afterEach, beforeEach, expect } from 'vitest'

// Runtime callbacks catch and log thrown errors (including failed assertions).
// Check them here, outside of the runtime's error boundary.
const errors = []
const unexpectedErrors = []
const originalError = console.error

beforeEach(() => {
  console.error = (...args) => { errors.push(args) }
})

afterEach(({ task }) => {
  console.error = originalError
  // Vitest inverts afterEach failures too for it.fails. Report those at suite level.
  if (task.fails && errors.length) {
    unexpectedErrors.push([task.name, errors.splice(0)])
    return
  }
  expect(errors.splice(0), 'Unexpected console.error calls').toEqual([])
})

afterAll(() => {
  expect(unexpectedErrors, 'Unexpected console.error calls in expected failures').toEqual([])
})

export const expectLoggedError = (message, error) => {
  expect(errors[0]).toEqual([`[HookTML] ${message}`, error])
  errors.shift()
}
