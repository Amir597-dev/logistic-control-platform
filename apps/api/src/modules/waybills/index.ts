// Public interface of the waybills module. Other modules import only from here.
export { PrismaShipmentReader } from './shipment-reader.js';
export { WaybillLookupService } from './waybill-lookups.service.js';
export {
  createWaybillsRouter,
  WAYBILL_COPY_HEADER,
  type WaybillsRouterDeps,
} from './waybills.routes.js';
export { WaybillService } from './waybills.service.js';
