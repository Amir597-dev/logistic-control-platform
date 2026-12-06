import type { DataEnvelope, Page, PaginationMeta } from '@lcs/contracts';
import type { Response } from 'express';

/** Writes the standard success envelope `{ data, meta: { requestId } }`. */
export function sendData(res: Response, status: number, data: unknown): void {
  const body: DataEnvelope<unknown> = { data, meta: { requestId: res.req.requestId } };
  res.status(status).json(body);
}

/** Writes a paginated list: `{ data: [...], meta: { requestId, page, pageSize, total } }`. */
export function sendPage(res: Response, page: Page<unknown>): void {
  const meta: PaginationMeta = {
    requestId: res.req.requestId,
    page: page.page,
    pageSize: page.pageSize,
    total: page.total,
  };
  res.status(200).json({ data: page.items, meta });
}

export function sendNoContent(res: Response): void {
  res.status(204).end();
}
