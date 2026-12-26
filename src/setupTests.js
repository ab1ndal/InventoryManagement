// jest-dom adds custom jest matchers for asserting on DOM nodes.
// allows you to do things like:
// expect(element).toHaveTextContent(/react/i)
// learn more: https://github.com/testing-library/jest-dom
import '@testing-library/jest-dom';

// Polyfill TextEncoder/TextDecoder for react-router v7 in jsdom environment
const { TextEncoder, TextDecoder } = require('util');
global.TextEncoder = TextEncoder;
global.TextDecoder = TextDecoder;

// jsdom has no crypto.randomUUID; browsers and Node do.
if (!global.crypto?.randomUUID) {
  Object.defineProperty(global, "crypto", { configurable: true, value: require("crypto").webcrypto });
}
