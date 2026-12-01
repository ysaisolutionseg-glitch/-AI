// Shared tenant defaults. Kept in its own module so both the storage layer and
// the tenant facade can import them without a circular dependency.

export const DEFAULT_TENANT_ID = "demo";
export const DEFAULT_TENANT_SLUG = "ys-demo";

export const DEFAULT_TENANT_CONFIG = {
  primaryColor: "#14b8a6",
  accentColor: "#f59e0b",
  greeting: "",
  logo: "",
  phone: "",
  email: "",
  webhookUrl: "",
  webhookSecret: "",
  googleSheetId: "",
};

export function createDefaultTenant() {
  return {
    id: DEFAULT_TENANT_ID,
    name: "YS AI Solutions Demo",
    slug: DEFAULT_TENANT_SLUG,
    config: { ...DEFAULT_TENANT_CONFIG },
    status: "active",
    subscription: "trial",
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

export const DEFAULT_TENANT = createDefaultTenant();
