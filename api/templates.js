// Public template catalogue API.

import { TEMPLATES } from "../lib/templates/index.js";

/**
 * List the available industry conversation templates.
 *
 * @param {import("express").Request} req
 * @param {import("express").Response} res
 * @returns Promise<void>
 */
export async function templatesHandler(req, res) {
  const templates = Object.values(TEMPLATES).map((template) => ({
    ...template,
    steps: (template.steps || []).map((step) => ({ ...step })),
  }));
  return res.json(templates);
}
