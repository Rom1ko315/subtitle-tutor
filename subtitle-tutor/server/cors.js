'use strict';

function isAllowedOrigin(origin, cfg) {
  if (!origin) return true;
  const match = /^chrome-extension:\/\/([a-p]{32})$/.exec(origin);
  const ids = cfg.server.allowedExtensionIds;
  return Boolean(match && Array.isArray(ids) && ids.includes(match[1]));
}

module.exports = { isAllowedOrigin };
