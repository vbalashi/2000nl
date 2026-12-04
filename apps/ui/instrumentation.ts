export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs" && process.env.NODE_ENV === "production"
    && process.env.NEXT_PHASE !== "phase-production-build"
    && process.env.PRODUCT_ANALYTICS_ENABLED === "true") {
    try {
      const { startProductAnalyticsWorker } = await import("./lib/analytics/productAnalyticsServer");
      startProductAnalyticsWorker();
    } catch {
      console.warn("Product analytics worker configuration failed");
    }
  }
}
