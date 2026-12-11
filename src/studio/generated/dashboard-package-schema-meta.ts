// Generated from schemas/honua-dashboard-package.v1.json. Do not edit.
// Run "npm run dashboard-package-schema:generate" after changing the schema.

/** `$id` of the schema this projection was generated from. */
export const HONUA_DASHBOARD_PACKAGE_SCHEMA_ID = "https://honua.io/schemas/honua-dashboard-package.v1.json" as const;

/** sha256 of the schema bytes. */
export const HONUA_DASHBOARD_PACKAGE_SCHEMA_SHA256 = "3ce351ac92fffa615102eb4cbe3e8f53c0dce22430c4fcb9eb55ae82319fa034" as const;

/** Top-level properties the schema requires. */
export const HONUA_DASHBOARD_PACKAGE_SCHEMA_REQUIRED = ["packageId","format","data","layout"] as const;

/** Every widget `kind` the schema admits. */
export const HONUA_DASHBOARD_PACKAGE_SCHEMA_WIDGET_KINDS = ["map","table","list","count","chart","filter"] as const;

/** Server-owned lifecycle fields the schema rejects. */
export const HONUA_DASHBOARD_PACKAGE_SCHEMA_SERVER_OWNED_FIELDS = ["status","createdAt","updatedAt","expiresAt","tenantId","ownerId","actorId","proposalId","operationInstanceId","auditId","correlationId","generation"] as const;
