/** Static, frontend-only design preview: no relay, no RPC, no wallet transactions. */
export const isPreview = process.env.NEXT_PUBLIC_PREVIEW_MODE === "true";
