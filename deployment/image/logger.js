"use strict";
// Replaces /app/dist/config/logger.js of the supplier's image. The original logs
// morgan's "combined" line, which holds the address and so the postcode.
Object.defineProperty(exports, "__esModule", { value: true });
const morgan = require("morgan");
const { configure } = require("../app/lib/logger");

// The route as declared ("/postcodes/:postcode"), never the address. A path that
// matches no route is not logged, because it can hold anything.
morgan.token("route", (req) =>
  req.route ? `${req.baseUrl}${req.route.path}` : "(no route)"
);

// Successful health checks are left out, failed ones are logged.
const skip = (req, res) =>
  res.statusCode >= 200 &&
  res.statusCode < 400 &&
  /^(GoogleHC|kube-probe)\//.test(req.headers["user-agent"] || "");

// config/renderer.js logs { error: error.message }. The messages for a malformed
// body or address quote what was sent, so everything between quotes is removed.
const clean = (entry) =>
  entry && typeof entry.error === "string"
    ? { ...entry, error: entry.error.replace(/['"`].*['"`]/s, "[removed]") }
    : entry;

exports.default = (app, config) => {
  const logger = configure(config);
  const error = logger.error.bind(logger);
  logger.error = (entry, ...rest) => error(clean(entry), ...rest);
  const stream = { write: (message) => logger.info(message.slice(0, -1)) };
  app.pcioLogger = logger;
  app.use(morgan(":method :route :status :response-time ms", { stream, skip }));
};
