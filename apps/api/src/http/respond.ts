import type { DataEnvelope } from '@lcs/contracts';
import type { Response } from 'express';

/** Writes the standard success envelope `{ data, meta: { requestId } }`. */
export function sendData(res: Response, status: number, data: unknown): void {
  const body: DataEnvelope<unknown> = { data, meta: { requestId: res.req.requestId } };
  res.status(status).json(body);
}

export function sendNoContent(res: Response): void {
  res.status(204).end();
}
