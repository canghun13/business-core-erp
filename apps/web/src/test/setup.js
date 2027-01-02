// react-router가 쓰는 TextEncoder는 jsdom 환경에 없다.
import { TextDecoder, TextEncoder } from 'node:util';

Object.assign(globalThis, { TextEncoder, TextDecoder });
