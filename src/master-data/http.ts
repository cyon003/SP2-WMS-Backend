import { Router } from "express";
import { authenticate, bearer, requirePermission } from "../auth/http.js";
import { AuthService } from "../auth/service.js";
import { MasterDataService } from "./service.js";
import { schemas } from "./validation.js";
// Reject stray query/body fields on routes that do not accept those inputs.
import { empty } from "../stage3/http-input.js";
import type { Kind } from "./validation.js";
export function masterDataRouter(auth: AuthService) {
  const router = Router(),
    service = new MasterDataService(auth);
  for (const kind of Object.keys(schemas) as Kind[]) {
    router.use("/" + kind, authenticate(auth));
    router.get("/" + kind, async (req, res) =>
      res.json(await service.list(bearer(req), kind, req.query)),
    );
    router.get("/" + kind + "/:id", async (req, res) =>
      res.json(await service.detail(bearer(req), kind, req.params.id)),
    );
    router.post("/" + kind, async (req, res) =>
      res.status(201).json(await service.save(bearer(req), kind, req.body)),
    );
    router.patch("/" + kind + "/:id", async (req, res) =>
      res.json(await service.save(bearer(req), kind, req.body, req.params.id)),
    );
  }
  // The existing /products middleware above also authenticates these nested gallery routes.
  router.get("/products/:id/images", async (req, res) =>
    res.json(await service.listImages(bearer(req), req.params.id, req.query)),
  );
  router.get("/products/:id/images/:imageId", async (req, res) => {
    empty.parse(req.query);
    res.json(
      await service.image(bearer(req), req.params.id, req.params.imageId),
    );
  });
  router.post("/products/:id/images", async (req, res) => {
    empty.parse(req.query);
    res
      .status(201)
      .json(await service.saveImage(bearer(req), req.params.id, req.body));
  });
  router.patch("/products/:id/images/:imageId", async (req, res) => {
    empty.parse(req.query);
    res.json(
      await service.saveImage(
        bearer(req),
        req.params.id,
        req.body,
        req.params.imageId,
      ),
    );
  });
  router.delete("/products/:id/images/:imageId", async (req, res) => {
    // Removing metadata needs no body and does not delete or fetch a remote file.
    empty.parse(req.query);
    empty.parse(req.body ?? {});
    res.json(
      await service.removeImage(bearer(req), req.params.id, req.params.imageId),
    );
  });
  router.get("/product-units", authenticate(auth), async (req, res) =>
    res.json(await service.units(bearer(req), req.query)),
  );
  router.get("/products/:id/barcodes/:barcodeId", async (req, res) =>
    res.json(
      await service.barcode(bearer(req), req.params.id, req.params.barcodeId),
    ),
  );
  router.get("/products/:id/barcodes", async (req, res) =>
    res.json(await service.listBarcodes(bearer(req), req.params.id, req.query)),
  );
  router.post("/products/:id/barcodes", async (req, res) =>
    res
      .status(201)
      .json(await service.saveBarcode(bearer(req), req.params.id, req.body)),
  );
  router.patch("/products/:id/barcodes/:barcodeId", async (req, res) =>
    res.json(
      await service.saveBarcode(
        bearer(req),
        req.params.id,
        req.body,
        req.params.barcodeId,
      ),
    ),
  );
  router.get(
    "/warehouses/:id/zones",
    requirePermission("warehouses.read"),
    async (req, res) => {
      await service.detail(bearer(req), "warehouses", req.params.id);
      res.json(
        await service.list(bearer(req), "zones", {
          ...req.query,
          warehouseId: req.params.id,
        }),
      );
    },
  );
  router.get(
    "/warehouses/:id/locations",
    requirePermission("warehouses.read"),
    async (req, res) => {
      await service.detail(bearer(req), "warehouses", req.params.id);
      res.json(
        await service.list(bearer(req), "locations", {
          ...req.query,
          warehouseId: req.params.id,
        }),
      );
    },
  );
  router.get(
    "/zones/:id/locations",
    requirePermission("warehouses.read"),
    async (req, res) => {
      await service.detail(bearer(req), "zones", req.params.id);
      res.json(
        await service.list(bearer(req), "locations", {
          ...req.query,
          zoneId: req.params.id,
        }),
      );
    },
  );
  return router;
}
