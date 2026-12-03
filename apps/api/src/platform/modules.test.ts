import { IncomingMessage, ServerResponse } from 'node:http';
import { Socket } from 'node:net';

import type { Request, Response } from 'express';
import { describe, expect, it } from 'vitest';

import { requireModule } from './modules.js';

// The middleware never reads the request or response; real (unconnected)
// Node instances stand in for them.
const req = new IncomingMessage(new Socket()) as Request;
const res = new ServerResponse(req) as Response;

describe('requireModule', () => {
  it('passes through when the module is enabled', () => {
    let called = false;
    void requireModule(['identity', 'orders'], 'orders')(req, res, () => {
      called = true;
    });
    expect(called).toBe(true);
  });

  it('hides a disabled module as not found', () => {
    expect(() => requireModule(['identity'], 'orders')(req, res, () => undefined)).toThrow(
      /not found/,
    );
  });
});
