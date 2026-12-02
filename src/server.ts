import { secureSockets } from "./auth/socket.js";
import { AuthService } from "./auth/service.js";
import { prisma } from "./lib/prisma.js";
import { securityConfig } from "./auth/security.js";

import "dotenv/config";
import { createServer } from "node:http";
import { Server } from "socket.io";
import app from "./app.js";

const PORT = Number(process.env.PORT || 5050);

const httpServer = createServer(app);

// Initialize Socket.IO
const io = new Server(httpServer, {
  cors: {
    origin: securityConfig().origins,
    credentials: true,
  },
});

secureSockets(io, new AuthService(prisma));

// Start Express and Socket.IO server
httpServer.listen(PORT, () => {
  console.log(
    `SiamHub WMS Backend running at http://localhost:${PORT}`
  );
});
