import { createServer } from "http";
import express from "express";
import dotenv from "dotenv";

import { jiraWebhookController } from "./controllers/jira.controller.js";
import {
  attachPipelineWebSocket,
  pipelineSubscriberCount,
} from "./realtime/pipelineBroadcaster.js";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);

const corsOrigin = process.env.CORS_ORIGIN || "*";

app.use((req, res, next) => {
  res.setHeader("Access-Control-Allow-Origin", corsOrigin);
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

app.use(express.json());

app.get("/health", (_, res) => {
  res.json({
    status: "ok",
    wsSubscribers: pipelineSubscriberCount(),
    wsPath: "/ws/pipeline",
  });
});

app.post("/webhooks/jira", jiraWebhookController);

const server = createServer(app);
attachPipelineWebSocket(server);

server.listen(PORT, () => {
  console.log(`SDLC automation listening on http://localhost:${PORT}`);
  console.log(`Pipeline live updates: ws://localhost:${PORT}/ws/pipeline`);
});
