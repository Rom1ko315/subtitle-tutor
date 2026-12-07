'use strict';

function isAllowedHost(host, port) {
  return Number.isInteger(port) && port > 0 && port <= 65535 &&
    (host === `127.0.0.1:${port}` || host === `localhost:${port}`);
}

function isAllowedOrigin(origin, cfg) {
  if (!origin) return true;
  const match = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin);
  const ids = cfg.server.allowedExtensionIds;
  return Boolean(match && Array.isArray(ids) && ids.includes(match[1]));
}

module.exports = { isAllowedHost, isAllowedOrigin };
