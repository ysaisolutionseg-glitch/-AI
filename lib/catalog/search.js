// Catalog v1: Structured search for projects and units.
// Re-exports from the data layer (lib/db-service.js) to avoid duplication.

import {
  searchUnits,
  searchProjects,
  getUnitByExternalId,
  getUnitsByExternalIds,
  getProjectById,
  getProjectBySlug,
} from "../db-service.js";

export {
  searchUnits,
  searchProjects,
  getUnitByExternalId,
  getUnitsByExternalIds,
  getProjectById,
  getProjectBySlug,
};