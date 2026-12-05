import type { Server } from "socket.io";
import { AuthService } from "./service.js";
export function secureSockets(io: Server, auth: AuthService) {
  io.use(async (socket, next) => {
    try {
      const identity = await auth.authenticate(
        String(socket.handshake.auth?.accessToken || ""),
      );
      socket.data.identity = identity;
      next();
    } catch {
      next(new Error("Authentication required"));
    }
  });
  io.on("connection", (socket) => {
    const token = String(socket.handshake.auth.accessToken);
    const synchronize = async () => {
      const identity = await auth.authenticate(token);
      for (const room of socket.rooms)
        if (room !== socket.id) await socket.leave(room);
      await socket.join(`user:${identity.id}`);
      for (const owner of identity.ownerIds)
        await socket.join(`owner:${owner}`);
      socket.data.identity = identity;
    };
    void synchronize()
      .then(() =>
        socket.emit("connection:ready", {
          message: "Connected to SiamHub WMS",
        }),
      )
      .catch(() => socket.disconnect(true));
    socket.use((_event, next) => {
      void synchronize()
        .then(() => next())
        .catch(() => {
          next(new Error("Session expired"));
          socket.disconnect(true);
        });
    });
    const timer = setInterval(
      () => void synchronize().catch(() => socket.disconnect(true)),
      5000,
    );
    timer.unref();
    socket.on("disconnect", () => clearInterval(timer));
  });
}
