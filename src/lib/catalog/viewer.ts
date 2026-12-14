import { cookies } from "next/headers";
import { readPreferences, visitorId, VISITOR_COOKIE } from "./preferences-db";
import type { Preferences, PreferenceView } from "./preferences";

export async function getViewerPreferences(view: PreferenceView): Promise<Preferences> {
  const visitor = visitorId((await cookies()).get(VISITOR_COOKIE)?.value);
  try {
    return readPreferences(visitor, view)!;
  } catch (error) {
    // A read-only or unavailable preferences DB must not take down the public catalog.
    console.error("Could not load catalog preferences", error);
    return { favorites: [], blocked: [], favoriteCounts: {}, blockCounts: {}, revision: "", catalog: "" };
  }
}
